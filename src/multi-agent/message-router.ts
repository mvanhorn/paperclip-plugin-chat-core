import type { PluginContext } from "../escalation/escalation-manager.js";
import type { IncomingMessage } from "../types.js";
import type { AgentSession } from "./session-registry.js";
import { SessionRegistry } from "./session-registry.js";

export type RoutingDecision =
  | { type: "single"; session: AgentSession; reason: string }
  | { type: "broadcast"; sessions: AgentSession[]; reason: string }
  | { type: "queued"; reason: string };

function msgMappingKey(chatId: string, messageId: string): string {
  return `msg_${chatId}_${messageId}`;
}

export class MessageRouter {
  constructor(private registry: SessionRegistry) {}

  async route(
    ctx: PluginContext,
    chatId: string,
    threadId: string,
    message: IncomingMessage,
  ): Promise<RoutingDecision> {
    const sessions = await this.registry.listSessions(ctx, chatId, threadId);
    if (sessions.length === 0) {
      return { type: "queued", reason: "no active sessions in thread" };
    }

    const activeSessions = sessions.filter(
      (s) => s.status === "active" || s.status === "waiting_escalation",
    );

    if (activeSessions.length === 0) {
      return { type: "queued", reason: "all agents are paused or waiting" };
    }

    const mentioned = this.extractMention(message.text, sessions);
    if (mentioned) {
      return {
        type: "single",
        session: mentioned,
        reason: `mentioned @${mentioned.agentName}`,
      };
    }

    if (message.replyToMessageId) {
      const mappedSessionId = (await ctx.state.get(
        msgMappingKey(chatId, message.replyToMessageId),
      )) as string | null;
      if (mappedSessionId) {
        const replyTarget = sessions.find((s) => s.sessionId === mappedSessionId);
        if (replyTarget) {
          return {
            type: "single",
            session: replyTarget,
            reason: "reply to agent message",
          };
        }
      }
    }

    const recent = await this.registry.getRecentlyActive(ctx, chatId, threadId);
    if (recent && (recent.status === "active" || recent.status === "waiting_escalation")) {
      return {
        type: "single",
        session: recent,
        reason: "most recently active agent",
      };
    }

    return { type: "queued", reason: "no suitable target found" };
  }

  extractMention(text: string, sessions: AgentSession[]): AgentSession | null {
    const mentionPattern = /@(\w+)/g;
    let match: RegExpExecArray | null;
    while ((match = mentionPattern.exec(text)) !== null) {
      const name = match[1].toLowerCase();
      const found = sessions.find(
        (s) =>
          s.agentName.toLowerCase() === name ||
          s.agentName.toLowerCase().includes(name) ||
          s.agentDisplayName.toLowerCase().includes(name),
      );
      if (found) {
        return found;
      }
    }
    return null;
  }
}
