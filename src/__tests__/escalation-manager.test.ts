import { describe, it, expect, vi, beforeEach } from "vitest";
import { EscalationManager } from "../escalation/escalation-manager.js";
import type { PluginContext } from "../escalation/escalation-manager.js";
import type { PlatformAdapter } from "../platform-adapter.js";
import type { EscalationCreatedEvent } from "../escalation/escalation-events.js";

function createMockContext(): PluginContext {
  const store = new Map<string, unknown>();
  return {
    state: {
      get: vi.fn(async (key: string) => store.get(key) ?? null),
      set: vi.fn(async (key: string, value: unknown) => {
        store.set(key, value);
      }),
      delete: vi.fn(async (key: string) => {
        store.delete(key);
      }),
      list: vi.fn(async (prefix: string) => {
        return [...store.keys()].filter((k) => k.startsWith(prefix));
      }),
    },
    emit: vi.fn(),
    config: {
      get: vi.fn((key: string) => {
        if (key === "escalationChatId") return "esc-channel-123";
        return undefined;
      }),
    },
  };
}

function createMockAdapter(): PlatformAdapter {
  return {
    platformId: "telegram",
    sendText: vi.fn(async () => ({
      chatId: "esc-channel-123",
      threadId: undefined,
      messageId: "msg-001",
    })),
    sendRichMessage: vi.fn(async () => ({
      chatId: "esc-channel-123",
      threadId: undefined,
      messageId: "msg-001",
    })),
    sendButtons: vi.fn(async () => ({
      chatId: "esc-channel-123",
      threadId: undefined,
      messageId: "msg-001",
    })),
    editMessage: vi.fn(async () => {}),
    downloadMedia: vi.fn(async () => Buffer.from("")),
    getMediaMetadata: vi.fn(() => ({
      type: "image" as const,
      mimeType: "image/png",
      fileSize: 0,
      fileName: "test.png",
    })),
    createThread: vi.fn(async () => "thread-001"),
    getThreadMessages: vi.fn(async () => []),
    formatAgentLabel: vi.fn((name: string) => `[${name}]`),
    formatMention: vi.fn((id: string) => `@${id}`),
    formatCodeBlock: vi.fn((code: string) => `\`\`\`\n${code}\n\`\`\``),
  };
}

function createTestEvent(overrides?: Partial<EscalationCreatedEvent>): EscalationCreatedEvent {
  return {
    escalationId: "esc-001",
    agentId: "agent-sales",
    companyId: "company-xyz",
    reason: "low_confidence",
    context: {
      conversationHistory: [
        { author: "user", text: "I want a refund", timestamp: 1000, isBot: false },
        { author: "bot", text: "Let me check on that", timestamp: 2000, isBot: true },
      ],
      agentReasoning: "Customer is requesting a refund which requires human approval",
      confidenceScore: 0.3,
      suggestedActions: ["Issue refund", "Offer store credit"],
      suggestedReply: "I understand you'd like a refund. Let me connect you with our team.",
    },
    timeout: {
      durationMs: 900000,
      defaultAction: "use_suggested_reply",
    },
    ...overrides,
  };
}

describe("EscalationManager", () => {
  let manager: EscalationManager;
  let ctx: PluginContext;
  let adapter: PlatformAdapter;

  beforeEach(() => {
    manager = new EscalationManager();
    ctx = createMockContext();
    adapter = createMockAdapter();
  });

  describe("create()", () => {
    it("stores escalation in state and calls adapter.sendButtons", async () => {
      const event = createTestEvent();
      await manager.create(ctx, event, adapter);

      expect(adapter.sendButtons).toHaveBeenCalledTimes(1);
      const [chatId, threadId, text, buttons] = (adapter.sendButtons as ReturnType<typeof vi.fn>).mock.calls[0];
      expect(chatId).toBe("esc-channel-123");
      expect(threadId).toBeUndefined();
      expect(text).toContain("ESCALATION from");
      expect(text).toContain("low_confidence");
      expect(text).toContain("0.3");
      expect(text).toContain("I want a refund");
      expect(text).toContain("Agent's reasoning:");
      expect(text).toContain("Suggested reply:");
      expect(buttons).toHaveLength(4);
      expect(buttons[0].label).toBe("Use Suggested Reply");

      expect(ctx.state.set).toHaveBeenCalledWith(
        "esc_esc-001",
        expect.objectContaining({
          escalationId: "esc-001",
          status: "pending",
        }),
      );

      expect(ctx.emit).toHaveBeenCalledWith(
        "escalation.created",
        expect.objectContaining({ escalationId: "esc-001" }),
      );
    });

    it("omits Use Suggested Reply button when no suggestedReply", async () => {
      const event = createTestEvent({
        context: {
          conversationHistory: [],
          agentReasoning: "test",
          suggestedActions: [],
          suggestedReply: undefined,
        },
      });
      await manager.create(ctx, event, adapter);

      const buttons = (adapter.sendButtons as ReturnType<typeof vi.fn>).mock.calls[0][3];
      expect(buttons).toHaveLength(3);
      expect(buttons[0].label).toBe("Reply to Customer");
    });
  });

  describe("respond()", () => {
    it("emits events and updates message", async () => {
      const event = createTestEvent();
      await manager.create(ctx, event, adapter);

      await manager.respond(ctx, "esc-001", "human-123", "Refund approved", "reply_to_customer", adapter);

      expect(ctx.emit).toHaveBeenCalledWith(
        "escalation.responded",
        expect.objectContaining({
          escalationId: "esc-001",
          responderId: "human-123",
          action: "reply_to_customer",
        }),
      );

      expect(adapter.editMessage).toHaveBeenCalledWith(
        expect.objectContaining({ messageId: "msg-001" }),
        expect.stringContaining("[RESOLVED - responded]"),
        [],
      );

      expect(ctx.emit).toHaveBeenCalledWith(
        "escalation.resolved",
        expect.objectContaining({
          escalationId: "esc-001",
          resolution: "responded",
        }),
      );
    });

    it("does nothing for already resolved escalation", async () => {
      const event = createTestEvent();
      await manager.create(ctx, event, adapter);
      await manager.respond(ctx, "esc-001", "human-1", "done", "dismiss", adapter);

      vi.mocked(ctx.emit).mockClear();
      vi.mocked(adapter.editMessage).mockClear();

      await manager.respond(ctx, "esc-001", "human-2", "also done", "dismiss", adapter);

      expect(ctx.emit).not.toHaveBeenCalled();
      expect(adapter.editMessage).not.toHaveBeenCalled();
    });
  });

  describe("checkTimeouts()", () => {
    it("finds expired escalations and resolves them", async () => {
      const event = createTestEvent({
        timeout: { durationMs: 1, defaultAction: "use_suggested_reply" },
      });
      await manager.create(ctx, event, adapter);

      // Manually set createdAt to the past so it's expired
      const stored = await ctx.state.get("esc_esc-001") as Record<string, unknown>;
      stored.createdAt = Date.now() - 10000;
      await ctx.state.set("esc_esc-001", stored);

      vi.mocked(ctx.emit).mockClear();

      await manager.checkTimeouts(ctx, adapter);

      expect(ctx.emit).toHaveBeenCalledWith(
        "escalation.timed_out",
        expect.objectContaining({
          escalationId: "esc-001",
          actionTaken: "use_suggested_reply",
        }),
      );

      expect(ctx.emit).toHaveBeenCalledWith(
        "escalation.resolved",
        expect.objectContaining({
          escalationId: "esc-001",
          resolution: "timed_out",
        }),
      );
    });

    it("skips escalations that are not yet expired", async () => {
      const event = createTestEvent({
        timeout: { durationMs: 999999999, defaultAction: "dismiss" },
      });
      await manager.create(ctx, event, adapter);
      vi.mocked(ctx.emit).mockClear();

      await manager.checkTimeouts(ctx, adapter);

      expect(ctx.emit).not.toHaveBeenCalledWith(
        "escalation.timed_out",
        expect.anything(),
      );
    });
  });

  describe("resolve()", () => {
    it("updates state to resolved and emits escalation.resolved", async () => {
      const event = createTestEvent();
      await manager.create(ctx, event, adapter);
      vi.mocked(ctx.emit).mockClear();

      await manager.resolve(ctx, "esc-001", "dismissed");

      const stored = await ctx.state.get("esc_esc-001") as Record<string, unknown>;
      expect(stored.status).toBe("resolved");
      expect(stored.resolution).toBe("dismissed");

      expect(ctx.emit).toHaveBeenCalledWith(
        "escalation.resolved",
        expect.objectContaining({
          escalationId: "esc-001",
          resolution: "dismissed",
        }),
      );
    });
  });
});
