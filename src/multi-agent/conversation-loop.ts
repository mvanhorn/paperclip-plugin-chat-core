import type { PluginContext } from "../escalation/escalation-manager.js";
import type { PlatformAdapter } from "../platform-adapter.js";
import type { AgentSession } from "./session-registry.js";
import { SessionRegistry } from "./session-registry.js";

export interface ConversationLoop {
  loopId: string;
  threadId: string;
  chatId: string;
  participants: string[];
  topic: string;
  maxTurns: number;
  turnsTaken: number;
  currentSpeaker: string;
  requiresHumanApprovalAt?: number;
  status: "active" | "paused_for_human" | "completed" | "stale";
  lastOutputHash?: string;
}

const MAX_TURNS_CAP = 50;
const DEFAULT_MAX_TURNS = 10;

function loopKey(chatId: string, threadId: string): string {
  return `loop_${chatId}_${threadId}`;
}

function simpleHash(text: string): string {
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    hash = ((hash << 5) - hash + ch) | 0;
  }
  return hash.toString(36);
}

let loopCounter = 0;

function generateLoopId(): string {
  loopCounter++;
  return `loop_${Date.now()}_${loopCounter}`;
}

export class ConversationOrchestrator {
  async startConversation(
    ctx: PluginContext,
    registry: SessionRegistry,
    initiator: AgentSession,
    targetAgentName: string,
    topic: string,
    opts: { maxTurns?: number; humanCheckpointAt?: number } = {},
  ): Promise<ConversationLoop> {
    const sessions = await registry.listSessions(ctx, initiator.sessionId ? initiator.sessionId : "", "");
    const target = sessions.find(
      (s) => s.agentName.toLowerCase() === targetAgentName.toLowerCase(),
    );

    const targetSessionId = target?.sessionId ?? targetAgentName;

    const maxTurns = Math.min(opts.maxTurns ?? DEFAULT_MAX_TURNS, MAX_TURNS_CAP);

    const loop: ConversationLoop = {
      loopId: generateLoopId(),
      threadId: "",
      chatId: "",
      participants: [initiator.sessionId, targetSessionId],
      topic,
      maxTurns,
      turnsTaken: 0,
      currentSpeaker: targetSessionId,
      requiresHumanApprovalAt: opts.humanCheckpointAt,
      status: "active",
    };

    return loop;
  }

  async startConversationInThread(
    ctx: PluginContext,
    chatId: string,
    threadId: string,
    registry: SessionRegistry,
    initiator: AgentSession,
    targetAgentName: string,
    topic: string,
    adapter: PlatformAdapter,
    opts: { maxTurns?: number; humanCheckpointAt?: number } = {},
  ): Promise<ConversationLoop> {
    const sessions = await registry.listSessions(ctx, chatId, threadId);
    const target = sessions.find(
      (s) => s.agentName.toLowerCase() === targetAgentName.toLowerCase(),
    );
    const targetSessionId = target?.sessionId ?? targetAgentName;

    const maxTurns = Math.min(opts.maxTurns ?? DEFAULT_MAX_TURNS, MAX_TURNS_CAP);

    const loop: ConversationLoop = {
      loopId: generateLoopId(),
      threadId,
      chatId,
      participants: [initiator.sessionId, targetSessionId],
      topic,
      maxTurns,
      turnsTaken: 0,
      currentSpeaker: targetSessionId,
      requiresHumanApprovalAt: opts.humanCheckpointAt,
      status: "active",
    };

    await ctx.state.set(loopKey(chatId, threadId), loop);

    ctx.emit("acp:message", {
      targetSessionId,
      text: `Discussion started by ${initiator.agentDisplayName} about: ${topic}`,
    });

    await adapter.sendText(
      chatId,
      threadId,
      `${adapter.formatAgentLabel(initiator.agentName)} started a discussion with ${adapter.formatAgentLabel(targetAgentName)} about: ${topic}`,
    );

    return loop;
  }

  async handleAgentOutput(
    ctx: PluginContext,
    loop: ConversationLoop,
    fromSession: AgentSession,
    output: string,
    adapter: PlatformAdapter,
  ): Promise<void> {
    loop.turnsTaken++;

    const hash = simpleHash(output);
    if (loop.lastOutputHash === hash) {
      loop.status = "stale";
      await ctx.state.set(loopKey(loop.chatId, loop.threadId), loop);
      await adapter.sendText(
        loop.chatId,
        loop.threadId,
        "Conversation loop detected repetitive output - pausing for human review.",
      );
      return;
    }
    loop.lastOutputHash = hash;

    if (loop.turnsTaken >= loop.maxTurns) {
      await this.completeLoop(ctx, loop, "max turns reached", adapter);
      return;
    }

    if (
      loop.requiresHumanApprovalAt !== undefined &&
      loop.turnsTaken === loop.requiresHumanApprovalAt
    ) {
      loop.status = "paused_for_human";
      await ctx.state.set(loopKey(loop.chatId, loop.threadId), loop);
      await adapter.sendText(
        loop.chatId,
        loop.threadId,
        `Conversation paused at turn ${loop.turnsTaken} for human review. Reply to continue.`,
      );
      return;
    }

    const otherParticipant = loop.participants.find(
      (p) => p !== fromSession.sessionId,
    );
    if (otherParticipant) {
      loop.currentSpeaker = otherParticipant;
      ctx.emit("acp:message", {
        targetSessionId: otherParticipant,
        text: output,
      });
    }

    await ctx.state.set(loopKey(loop.chatId, loop.threadId), loop);
  }

  async humanInterrupt(
    ctx: PluginContext,
    loop: ConversationLoop,
    message: string,
  ): Promise<void> {
    for (const participantId of loop.participants) {
      ctx.emit("acp:message", {
        targetSessionId: participantId,
        text: `[Human]: ${message}`,
      });
    }

    if (loop.status === "paused_for_human") {
      loop.status = "active";
      await ctx.state.set(loopKey(loop.chatId, loop.threadId), loop);
    }
  }

  async completeLoop(
    ctx: PluginContext,
    loop: ConversationLoop,
    reason: string,
    adapter?: PlatformAdapter,
  ): Promise<void> {
    loop.status = "completed";
    await ctx.state.set(loopKey(loop.chatId, loop.threadId), loop);

    if (adapter) {
      await adapter.sendText(
        loop.chatId,
        loop.threadId,
        `Conversation completed after ${loop.turnsTaken} turns. Reason: ${reason}`,
      );
    }
  }
}
