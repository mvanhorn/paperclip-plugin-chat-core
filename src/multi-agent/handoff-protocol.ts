import type { PluginContext } from "../escalation/escalation-manager.js";
import type { PlatformAdapter } from "../platform-adapter.js";
import type { AgentSession } from "./session-registry.js";
import { SessionRegistry } from "./session-registry.js";

export interface HandoffEvent {
  sourceSessionId: string;
  sourceAgentName: string;
  targetAgentName: string;
  reason: string;
  artifacts: Array<{
    type: "file" | "url" | "text";
    name: string;
    content: string;
  }>;
  contextSummary: string;
  requiresApproval: boolean;
}

export interface HandoffResult {
  accepted: boolean;
  targetSessionId?: string;
  message: string;
}

interface StoredHandoff {
  handoffId: string;
  chatId: string;
  threadId: string;
  event: HandoffEvent;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
}

function handoffKey(handoffId: string): string {
  return `handoff_${handoffId}`;
}

let handoffCounter = 0;

function generateHandoffId(): string {
  handoffCounter++;
  return `hoff_${Date.now()}_${handoffCounter}`;
}

export class HandoffProtocol {
  constructor(private registry: SessionRegistry) {}

  async initiateHandoff(
    ctx: PluginContext,
    chatId: string,
    threadId: string,
    handoff: HandoffEvent,
    adapter: PlatformAdapter,
  ): Promise<HandoffResult> {
    const sessions = await this.registry.listSessions(ctx, chatId, threadId);
    const target = sessions.find(
      (s) => s.agentName.toLowerCase() === handoff.targetAgentName.toLowerCase(),
    );

    if (!target) {
      return {
        accepted: true,
        message: `Target agent "${handoff.targetAgentName}" needs spawning`,
      };
    }

    if (handoff.requiresApproval) {
      const handoffId = generateHandoffId();
      const stored: StoredHandoff = {
        handoffId,
        chatId,
        threadId,
        event: handoff,
        status: "pending",
        createdAt: new Date().toISOString(),
      };
      await ctx.state.set(handoffKey(handoffId), stored);

      await adapter.sendButtons(chatId, threadId, buildHandoffText(handoff), [
        {
          label: "Approve",
          callbackData: `handoff:approve:${handoffId}`,
          style: "primary",
        },
        {
          label: "Reject",
          callbackData: `handoff:reject:${handoffId}`,
          style: "danger",
        },
      ]);

      return {
        accepted: false,
        targetSessionId: target.sessionId,
        message: `Handoff pending approval (${handoffId})`,
      };
    }

    ctx.emit("acp:message", {
      targetSessionId: target.sessionId,
      text: buildHandoffContext(handoff),
    });

    await adapter.sendText(
      chatId,
      threadId,
      `${adapter.formatAgentLabel(handoff.sourceAgentName)} Handing off to ${adapter.formatAgentLabel(handoff.targetAgentName)}: ${handoff.reason}`,
    );

    return {
      accepted: true,
      targetSessionId: target.sessionId,
      message: "Handoff completed",
    };
  }

  async approveHandoff(
    ctx: PluginContext,
    chatId: string,
    threadId: string,
    handoffId: string,
  ): Promise<void> {
    const stored = (await ctx.state.get(handoffKey(handoffId))) as StoredHandoff | null;
    if (!stored || stored.status !== "pending") {
      return;
    }

    stored.status = "approved";
    await ctx.state.set(handoffKey(handoffId), stored);

    const sessions = await this.registry.listSessions(ctx, chatId, threadId);
    const target = sessions.find(
      (s) =>
        s.agentName.toLowerCase() === stored.event.targetAgentName.toLowerCase(),
    );

    if (target) {
      ctx.emit("acp:message", {
        targetSessionId: target.sessionId,
        text: buildHandoffContext(stored.event),
      });
    }
  }

  async rejectHandoff(
    ctx: PluginContext,
    chatId: string,
    threadId: string,
    handoffId: string,
  ): Promise<void> {
    const stored = (await ctx.state.get(handoffKey(handoffId))) as StoredHandoff | null;
    if (!stored || stored.status !== "pending") {
      return;
    }

    stored.status = "rejected";
    await ctx.state.set(handoffKey(handoffId), stored);

    const sessions = await this.registry.listSessions(ctx, chatId, threadId);
    const source = sessions.find(
      (s) => s.sessionId === stored.event.sourceSessionId,
    );

    if (source) {
      ctx.emit("acp:message", {
        targetSessionId: source.sessionId,
        text: `Handoff to ${stored.event.targetAgentName} was rejected.`,
      });
    }
  }
}

function buildHandoffText(handoff: HandoffEvent): string {
  const lines = [
    `Handoff: ${handoff.sourceAgentName} -> ${handoff.targetAgentName}`,
    `Reason: ${handoff.reason}`,
    "",
    `Context: ${handoff.contextSummary}`,
  ];
  if (handoff.artifacts.length > 0) {
    lines.push("", "Artifacts:");
    for (const a of handoff.artifacts) {
      lines.push(`- [${a.type}] ${a.name}`);
    }
  }
  return lines.join("\n");
}

function buildHandoffContext(handoff: HandoffEvent): string {
  const lines = [
    `Handoff from ${handoff.sourceAgentName}: ${handoff.reason}`,
    "",
    handoff.contextSummary,
  ];
  if (handoff.artifacts.length > 0) {
    lines.push("", "Artifacts:");
    for (const a of handoff.artifacts) {
      lines.push(`[${a.type}] ${a.name}: ${a.content}`);
    }
  }
  return lines.join("\n");
}
