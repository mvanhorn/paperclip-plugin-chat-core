import { describe, it, expect, vi, beforeEach } from "vitest";
import { ConversationOrchestrator } from "../multi-agent/conversation-loop.js";
import type { ConversationLoop } from "../multi-agent/conversation-loop.js";
import { SessionRegistry } from "../multi-agent/session-registry.js";
import type { AgentSession } from "../multi-agent/session-registry.js";
import type { PluginContext } from "../escalation/escalation-manager.js";
import type { PlatformAdapter } from "../platform-adapter.js";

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
      get: vi.fn(() => undefined),
    },
  };
}

function createMockAdapter(): PlatformAdapter {
  return {
    platformId: "telegram",
    sendText: vi.fn(async () => ({
      chatId: "c1",
      threadId: "t1",
      messageId: "msg-001",
    })),
    sendRichMessage: vi.fn(async () => ({
      chatId: "c1",
      threadId: "t1",
      messageId: "msg-001",
    })),
    sendButtons: vi.fn(async () => ({
      chatId: "c1",
      threadId: "t1",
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

function makeSession(overrides: Partial<AgentSession> = {}): AgentSession {
  return {
    sessionId: "sess-1",
    agentName: "designer",
    agentDisplayName: "Noa (Designer)",
    spawnedAt: "2026-03-19T00:00:00Z",
    status: "active",
    lastActivityAt: "2026-03-19T00:00:00Z",
    ...overrides,
  };
}

describe("ConversationOrchestrator", () => {
  let orchestrator: ConversationOrchestrator;
  let registry: SessionRegistry;
  let ctx: PluginContext;
  let adapter: PlatformAdapter;

  beforeEach(() => {
    orchestrator = new ConversationOrchestrator();
    registry = new SessionRegistry();
    ctx = createMockContext();
    adapter = createMockAdapter();
  });

  describe("startConversationInThread()", () => {
    it("creates a loop and emits acp:message to target", async () => {
      const initiator = makeSession({ sessionId: "s1", agentName: "designer" });
      const target = makeSession({ sessionId: "s2", agentName: "developer" });
      await registry.spawn(ctx, "c1", "t1", initiator);
      await registry.spawn(ctx, "c1", "t1", target);

      const loop = await orchestrator.startConversationInThread(
        ctx, "c1", "t1", registry, initiator, "developer", "Review the mockup",
        adapter,
      );

      expect(loop.status).toBe("active");
      expect(loop.participants).toContain("s1");
      expect(loop.participants).toContain("s2");
      expect(loop.topic).toBe("Review the mockup");
      expect(loop.turnsTaken).toBe(0);

      expect(ctx.emit).toHaveBeenCalledWith("acp:message", expect.objectContaining({
        targetSessionId: "s2",
      }));

      expect(adapter.sendText).toHaveBeenCalledWith(
        "c1", "t1",
        expect.stringContaining("started a discussion"),
      );
    });
  });

  describe("handleAgentOutput()", () => {
    it("increments turns and routes to other participant", async () => {
      const initiator = makeSession({ sessionId: "s1", agentName: "designer" });
      const target = makeSession({ sessionId: "s2", agentName: "developer" });
      await registry.spawn(ctx, "c1", "t1", initiator);
      await registry.spawn(ctx, "c1", "t1", target);

      const loop = await orchestrator.startConversationInThread(
        ctx, "c1", "t1", registry, initiator, "developer", "test topic", adapter,
      );

      vi.mocked(ctx.emit).mockClear();

      await orchestrator.handleAgentOutput(ctx, loop, target, "Here is my review", adapter);

      expect(loop.turnsTaken).toBe(1);
      expect(ctx.emit).toHaveBeenCalledWith("acp:message", expect.objectContaining({
        targetSessionId: "s1",
        text: "Here is my review",
      }));
    });

    it("detects stale loop with repeated output", async () => {
      const initiator = makeSession({ sessionId: "s1" });
      const target = makeSession({ sessionId: "s2", agentName: "developer" });
      await registry.spawn(ctx, "c1", "t1", initiator);
      await registry.spawn(ctx, "c1", "t1", target);

      const loop = await orchestrator.startConversationInThread(
        ctx, "c1", "t1", registry, initiator, "developer", "topic", adapter,
      );

      await orchestrator.handleAgentOutput(ctx, loop, target, "same output", adapter);
      await orchestrator.handleAgentOutput(ctx, loop, initiator, "same output", adapter);

      expect(loop.status).toBe("stale");
      expect(adapter.sendText).toHaveBeenCalledWith(
        "c1", "t1",
        expect.stringContaining("repetitive output"),
      );
    });

    it("completes loop when maxTurns reached", async () => {
      const initiator = makeSession({ sessionId: "s1" });
      const target = makeSession({ sessionId: "s2", agentName: "developer" });
      await registry.spawn(ctx, "c1", "t1", initiator);
      await registry.spawn(ctx, "c1", "t1", target);

      const loop = await orchestrator.startConversationInThread(
        ctx, "c1", "t1", registry, initiator, "developer", "topic", adapter,
        { maxTurns: 2 },
      );

      await orchestrator.handleAgentOutput(ctx, loop, target, "turn 1", adapter);
      await orchestrator.handleAgentOutput(ctx, loop, initiator, "turn 2", adapter);

      expect(loop.status).toBe("completed");
      expect(adapter.sendText).toHaveBeenCalledWith(
        "c1", "t1",
        expect.stringContaining("completed after 2 turns"),
      );
    });

    it("pauses at humanCheckpointAt", async () => {
      const initiator = makeSession({ sessionId: "s1" });
      const target = makeSession({ sessionId: "s2", agentName: "developer" });
      await registry.spawn(ctx, "c1", "t1", initiator);
      await registry.spawn(ctx, "c1", "t1", target);

      const loop = await orchestrator.startConversationInThread(
        ctx, "c1", "t1", registry, initiator, "developer", "topic", adapter,
        { maxTurns: 10, humanCheckpointAt: 1 },
      );

      await orchestrator.handleAgentOutput(ctx, loop, target, "first output", adapter);

      expect(loop.status).toBe("paused_for_human");
      expect(adapter.sendText).toHaveBeenCalledWith(
        "c1", "t1",
        expect.stringContaining("paused at turn 1"),
      );
    });
  });

  describe("humanInterrupt()", () => {
    it("sends message to all participants and resumes paused loop", async () => {
      const initiator = makeSession({ sessionId: "s1" });
      const target = makeSession({ sessionId: "s2", agentName: "developer" });
      await registry.spawn(ctx, "c1", "t1", initiator);
      await registry.spawn(ctx, "c1", "t1", target);

      const loop = await orchestrator.startConversationInThread(
        ctx, "c1", "t1", registry, initiator, "developer", "topic", adapter,
        { humanCheckpointAt: 1 },
      );

      await orchestrator.handleAgentOutput(ctx, loop, target, "first output", adapter);
      expect(loop.status).toBe("paused_for_human");

      vi.mocked(ctx.emit).mockClear();

      await orchestrator.humanInterrupt(ctx, loop, "Looks good, continue");

      expect(loop.status).toBe("active");
      expect(ctx.emit).toHaveBeenCalledWith("acp:message", expect.objectContaining({
        targetSessionId: "s1",
        text: "[Human]: Looks good, continue",
      }));
      expect(ctx.emit).toHaveBeenCalledWith("acp:message", expect.objectContaining({
        targetSessionId: "s2",
        text: "[Human]: Looks good, continue",
      }));
    });
  });

  describe("completeLoop()", () => {
    it("sets status to completed and posts summary", async () => {
      const loop: ConversationLoop = {
        loopId: "loop-1",
        threadId: "t1",
        chatId: "c1",
        participants: ["s1", "s2"],
        topic: "test",
        maxTurns: 10,
        turnsTaken: 5,
        currentSpeaker: "s1",
        status: "active",
      };

      await orchestrator.completeLoop(ctx, loop, "manual stop", adapter);

      expect(loop.status).toBe("completed");
      expect(adapter.sendText).toHaveBeenCalledWith(
        "c1", "t1",
        expect.stringContaining("completed after 5 turns"),
      );
    });
  });
});
