import { describe, it, expect, vi, beforeEach } from "vitest";
import { MessageRouter } from "../multi-agent/message-router.js";
import { SessionRegistry } from "../multi-agent/session-registry.js";
import type { AgentSession } from "../multi-agent/session-registry.js";
import type { PluginContext } from "../escalation/escalation-manager.js";
import type { IncomingMessage } from "../types.js";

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

describe("MessageRouter", () => {
  let registry: SessionRegistry;
  let router: MessageRouter;
  let ctx: PluginContext;

  beforeEach(() => {
    registry = new SessionRegistry();
    router = new MessageRouter(registry);
    ctx = createMockContext();
  });

  describe("extractMention()", () => {
    it("extracts exact agent name match", () => {
      const sessions = [
        makeSession({ sessionId: "s1", agentName: "designer" }),
        makeSession({ sessionId: "s2", agentName: "developer" }),
      ];
      const result = router.extractMention("Hey @designer can you help?", sessions);
      expect(result?.sessionId).toBe("s1");
    });

    it("extracts partial match on display name", () => {
      const sessions = [
        makeSession({ sessionId: "s1", agentName: "designer", agentDisplayName: "Noa (Designer)" }),
      ];
      const result = router.extractMention("@noa please review", sessions);
      expect(result?.sessionId).toBe("s1");
    });

    it("returns null when no mention matches", () => {
      const sessions = [makeSession({ agentName: "designer" })];
      const result = router.extractMention("no mentions here", sessions);
      expect(result).toBeNull();
    });

    it("returns null for unrecognized mention", () => {
      const sessions = [makeSession({ agentName: "designer" })];
      const result = router.extractMention("@unknown help", sessions);
      expect(result).toBeNull();
    });
  });

  describe("route()", () => {
    it("routes to mentioned agent", async () => {
      await registry.spawn(ctx, "c1", "t1", makeSession({ sessionId: "s1", agentName: "designer" }));
      await registry.spawn(ctx, "c1", "t1", makeSession({ sessionId: "s2", agentName: "developer" }));

      const msg: IncomingMessage = {
        chatId: "c1",
        threadId: "t1",
        text: "Hey @developer fix this",
        author: "user-1",
      };

      const decision = await router.route(ctx, "c1", "t1", msg);
      expect(decision.type).toBe("single");
      if (decision.type === "single") {
        expect(decision.session.sessionId).toBe("s2");
        expect(decision.reason).toContain("mentioned");
      }
    });

    it("falls back to most recently active", async () => {
      await registry.spawn(ctx, "c1", "t1", makeSession({
        sessionId: "s1",
        lastActivityAt: "2026-03-19T00:00:00Z",
      }));
      await registry.spawn(ctx, "c1", "t1", makeSession({
        sessionId: "s2",
        agentName: "developer",
        lastActivityAt: "2026-03-19T01:00:00Z",
      }));

      const msg: IncomingMessage = {
        chatId: "c1",
        threadId: "t1",
        text: "just a message",
        author: "user-1",
      };

      const decision = await router.route(ctx, "c1", "t1", msg);
      expect(decision.type).toBe("single");
      if (decision.type === "single") {
        expect(decision.session.sessionId).toBe("s2");
        expect(decision.reason).toBe("most recently active agent");
      }
    });

    it("returns queued when all agents are paused", async () => {
      await registry.spawn(ctx, "c1", "t1", makeSession({ sessionId: "s1", status: "paused" }));
      await registry.spawn(ctx, "c1", "t1", makeSession({
        sessionId: "s2",
        agentName: "developer",
        status: "waiting_approval",
      }));

      const msg: IncomingMessage = {
        chatId: "c1",
        threadId: "t1",
        text: "hello?",
        author: "user-1",
      };

      const decision = await router.route(ctx, "c1", "t1", msg);
      expect(decision.type).toBe("queued");
    });

    it("returns queued when no sessions exist", async () => {
      const msg: IncomingMessage = {
        chatId: "c1",
        threadId: "t1",
        text: "hello",
        author: "user-1",
      };

      const decision = await router.route(ctx, "c1", "t1", msg);
      expect(decision.type).toBe("queued");
      expect(decision.reason).toContain("no active sessions");
    });

    it("routes to agent by reply-to message mapping", async () => {
      await registry.spawn(ctx, "c1", "t1", makeSession({ sessionId: "s1", agentName: "designer" }));
      await registry.spawn(ctx, "c1", "t1", makeSession({ sessionId: "s2", agentName: "developer" }));

      await ctx.state.set("msg_c1_msg-42", "s1");

      const msg: IncomingMessage = {
        chatId: "c1",
        threadId: "t1",
        text: "good idea",
        author: "user-1",
        replyToMessageId: "msg-42",
      };

      const decision = await router.route(ctx, "c1", "t1", msg);
      expect(decision.type).toBe("single");
      if (decision.type === "single") {
        expect(decision.session.sessionId).toBe("s1");
        expect(decision.reason).toBe("reply to agent message");
      }
    });
  });
});
