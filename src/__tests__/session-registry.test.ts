import { describe, it, expect, vi, beforeEach } from "vitest";
import { SessionRegistry } from "../multi-agent/session-registry.js";
import type { AgentSession } from "../multi-agent/session-registry.js";
import type { PluginContext } from "../escalation/escalation-manager.js";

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

describe("SessionRegistry", () => {
  let registry: SessionRegistry;
  let ctx: PluginContext;

  beforeEach(() => {
    registry = new SessionRegistry();
    ctx = createMockContext();
  });

  describe("spawn()", () => {
    it("adds a session to state", async () => {
      const session = makeSession();
      await registry.spawn(ctx, "chat-1", "thread-1", session);

      const sessions = await registry.listSessions(ctx, "chat-1", "thread-1");
      expect(sessions).toHaveLength(1);
      expect(sessions[0].sessionId).toBe("sess-1");
    });

    it("allows up to 5 concurrent sessions", async () => {
      for (let i = 1; i <= 5; i++) {
        await registry.spawn(
          ctx,
          "chat-1",
          "thread-1",
          makeSession({ sessionId: `sess-${i}`, agentName: `agent-${i}` }),
        );
      }

      const sessions = await registry.listSessions(ctx, "chat-1", "thread-1");
      expect(sessions).toHaveLength(5);
    });

    it("throws when exceeding max 5 sessions", async () => {
      for (let i = 1; i <= 5; i++) {
        await registry.spawn(
          ctx,
          "chat-1",
          "thread-1",
          makeSession({
            sessionId: `sess-${i}`,
            agentName: `agent-${i}`,
            agentDisplayName: `Agent ${i}`,
          }),
        );
      }

      await expect(
        registry.spawn(
          ctx,
          "chat-1",
          "thread-1",
          makeSession({ sessionId: "sess-6", agentName: "agent-6" }),
        ),
      ).rejects.toThrow("Max 5 concurrent agents");
    });
  });

  describe("remove()", () => {
    it("removes a session by ID", async () => {
      await registry.spawn(ctx, "chat-1", "thread-1", makeSession({ sessionId: "sess-1" }));
      await registry.spawn(ctx, "chat-1", "thread-1", makeSession({ sessionId: "sess-2", agentName: "dev" }));

      await registry.remove(ctx, "chat-1", "thread-1", "sess-1");

      const sessions = await registry.listSessions(ctx, "chat-1", "thread-1");
      expect(sessions).toHaveLength(1);
      expect(sessions[0].sessionId).toBe("sess-2");
    });
  });

  describe("resolveTarget()", () => {
    it("resolves by @mention matching agentName", async () => {
      await registry.spawn(ctx, "chat-1", "thread-1", makeSession({ sessionId: "s1", agentName: "designer" }));
      await registry.spawn(ctx, "chat-1", "thread-1", makeSession({ sessionId: "s2", agentName: "developer" }));

      const result = await registry.resolveTarget(ctx, "chat-1", "thread-1", "designer");
      expect(result?.sessionId).toBe("s1");
    });

    it("resolves by partial match on displayName", async () => {
      await registry.spawn(ctx, "chat-1", "thread-1", makeSession({
        sessionId: "s1",
        agentName: "designer",
        agentDisplayName: "Noa (Designer)",
      }));

      const result = await registry.resolveTarget(ctx, "chat-1", "thread-1", "noa");
      expect(result?.sessionId).toBe("s1");
    });

    it("falls back to most recently active when no mention", async () => {
      await registry.spawn(ctx, "chat-1", "thread-1", makeSession({
        sessionId: "s1",
        lastActivityAt: "2026-03-19T00:00:00Z",
      }));
      await registry.spawn(ctx, "chat-1", "thread-1", makeSession({
        sessionId: "s2",
        agentName: "developer",
        lastActivityAt: "2026-03-19T01:00:00Z",
      }));

      const result = await registry.resolveTarget(ctx, "chat-1", "thread-1");
      expect(result?.sessionId).toBe("s2");
    });

    it("returns null when no sessions exist", async () => {
      const result = await registry.resolveTarget(ctx, "chat-1", "thread-1");
      expect(result).toBeNull();
    });
  });

  describe("lazy migration from old 1:1 format", () => {
    it("migrates legacy format to array", async () => {
      const legacy = {
        sessionId: "old-sess",
        agentName: "support",
        boundAt: "2026-01-01T00:00:00Z",
      };
      await ctx.state.set("sessions_chat-1_thread-1", legacy);

      const sessions = await registry.listSessions(ctx, "chat-1", "thread-1");
      expect(sessions).toHaveLength(1);
      expect(sessions[0].sessionId).toBe("old-sess");
      expect(sessions[0].agentDisplayName).toBe("support");
      expect(sessions[0].status).toBe("active");
      expect(sessions[0].spawnedAt).toBe("2026-01-01T00:00:00Z");
    });
  });

  describe("updateActivity()", () => {
    it("updates lastActivityAt for a session", async () => {
      await registry.spawn(ctx, "chat-1", "thread-1", makeSession({
        sessionId: "s1",
        lastActivityAt: "2026-03-19T00:00:00Z",
      }));

      await registry.updateActivity(ctx, "chat-1", "thread-1", "s1");

      const sessions = await registry.listSessions(ctx, "chat-1", "thread-1");
      expect(sessions[0].lastActivityAt).not.toBe("2026-03-19T00:00:00Z");
    });
  });

  describe("updateStatus()", () => {
    it("updates status for a session", async () => {
      await registry.spawn(ctx, "chat-1", "thread-1", makeSession({ sessionId: "s1" }));

      await registry.updateStatus(ctx, "chat-1", "thread-1", "s1", "paused");

      const sessions = await registry.listSessions(ctx, "chat-1", "thread-1");
      expect(sessions[0].status).toBe("paused");
    });
  });
});
