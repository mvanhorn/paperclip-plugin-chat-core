import type { PluginContext } from "../escalation/escalation-manager.js";

export interface AgentSession {
  sessionId: string;
  agentName: string;
  agentDisplayName: string;
  spawnedAt: string;
  status: "active" | "paused" | "waiting_approval" | "waiting_escalation";
  lastActivityAt: string;
}

interface LegacySession {
  sessionId: string;
  agentName: string;
  boundAt: string;
}

const MAX_SESSIONS_PER_THREAD = 5;

function stateKey(chatId: string, threadId: string): string {
  return `sessions_${chatId}_${threadId}`;
}

function isLegacyFormat(value: unknown): value is LegacySession {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const v = value as Record<string, unknown>;
  return typeof v.sessionId === "string" && typeof v.boundAt === "string" && !("spawnedAt" in v);
}

function migrateLegacy(legacy: LegacySession): AgentSession {
  return {
    sessionId: legacy.sessionId,
    agentName: legacy.agentName,
    agentDisplayName: legacy.agentName,
    spawnedAt: legacy.boundAt,
    status: "active",
    lastActivityAt: legacy.boundAt,
  };
}

export class SessionRegistry {
  async spawn(
    ctx: PluginContext,
    chatId: string,
    threadId: string,
    session: AgentSession,
  ): Promise<void> {
    const sessions = await this.listSessions(ctx, chatId, threadId);
    if (sessions.length >= MAX_SESSIONS_PER_THREAD) {
      const names = sessions.map((s) => s.agentDisplayName).join(", ");
      throw new Error(
        `Max ${MAX_SESSIONS_PER_THREAD} concurrent agents per thread. Active: ${names}`,
      );
    }
    sessions.push(session);
    await ctx.state.set(stateKey(chatId, threadId), sessions);
  }

  async remove(
    ctx: PluginContext,
    chatId: string,
    threadId: string,
    sessionId: string,
  ): Promise<void> {
    const sessions = await this.listSessions(ctx, chatId, threadId);
    const filtered = sessions.filter((s) => s.sessionId !== sessionId);
    await ctx.state.set(stateKey(chatId, threadId), filtered);
  }

  async listSessions(
    ctx: PluginContext,
    chatId: string,
    threadId: string,
  ): Promise<AgentSession[]> {
    const raw = await ctx.state.get(stateKey(chatId, threadId));
    if (raw === null || raw === undefined) {
      return [];
    }
    if (isLegacyFormat(raw)) {
      const migrated = [migrateLegacy(raw)];
      await ctx.state.set(stateKey(chatId, threadId), migrated);
      return migrated;
    }
    if (Array.isArray(raw)) {
      return raw as AgentSession[];
    }
    return [];
  }

  async resolveTarget(
    ctx: PluginContext,
    chatId: string,
    threadId: string,
    mentionedAgent?: string,
  ): Promise<AgentSession | null> {
    const sessions = await this.listSessions(ctx, chatId, threadId);
    if (sessions.length === 0) {
      return null;
    }
    if (mentionedAgent) {
      const lower = mentionedAgent.toLowerCase();
      const match = sessions.find(
        (s) =>
          s.agentName.toLowerCase().includes(lower) ||
          s.agentDisplayName.toLowerCase().includes(lower),
      );
      if (match) {
        return match;
      }
    }
    return this.getRecentlyActive(ctx, chatId, threadId);
  }

  async getRecentlyActive(
    ctx: PluginContext,
    chatId: string,
    threadId: string,
  ): Promise<AgentSession | null> {
    const sessions = await this.listSessions(ctx, chatId, threadId);
    if (sessions.length === 0) {
      return null;
    }
    let best = sessions[0];
    for (let i = 1; i < sessions.length; i++) {
      if (sessions[i].lastActivityAt > best.lastActivityAt) {
        best = sessions[i];
      }
    }
    return best;
  }

  async updateActivity(
    ctx: PluginContext,
    chatId: string,
    threadId: string,
    sessionId: string,
  ): Promise<void> {
    const sessions = await this.listSessions(ctx, chatId, threadId);
    const session = sessions.find((s) => s.sessionId === sessionId);
    if (session) {
      session.lastActivityAt = new Date().toISOString();
      await ctx.state.set(stateKey(chatId, threadId), sessions);
    }
  }

  async updateStatus(
    ctx: PluginContext,
    chatId: string,
    threadId: string,
    sessionId: string,
    status: AgentSession["status"],
  ): Promise<void> {
    const sessions = await this.listSessions(ctx, chatId, threadId);
    const session = sessions.find((s) => s.sessionId === sessionId);
    if (session) {
      session.status = status;
      await ctx.state.set(stateKey(chatId, threadId), sessions);
    }
  }
}
