import type { PlatformAdapter } from "../platform-adapter.js";
import type { ActionButton, ThreadMessage } from "../types.js";
import type {
  EscalationCreatedEvent,
  EscalationResolution,
  EscalationResponseAction,
} from "./escalation-events.js";
import { TimeoutScheduler } from "./timeout-scheduler.js";

export interface PluginContext {
  state: {
    get(key: string): Promise<unknown>;
    set(key: string, value: unknown): Promise<void>;
    delete(key: string): Promise<void>;
    list(prefix: string): Promise<string[]>;
  };
  emit(event: string, payload: unknown): void;
  config: {
    get(key: string): string | undefined;
  };
}

interface StoredEscalation {
  escalationId: string;
  agentId: string;
  companyId: string;
  reason: string;
  context: EscalationCreatedEvent["context"];
  timeout: EscalationCreatedEvent["timeout"];
  messageRef: { chatId: string; threadId: string | undefined; messageId: string };
  createdAt: number;
  status: "pending" | "resolved";
  resolution?: EscalationResolution;
}

function stateKey(escalationId: string): string {
  return `esc_${escalationId}`;
}

function formatConversationHistory(messages: ThreadMessage[]): string {
  const recent = messages.slice(-5);
  return recent
    .map((m) => `${m.isBot ? "[Bot]" : "[User]"} ${m.author}: ${m.text}`)
    .join("\n");
}

function buildEscalationText(event: EscalationCreatedEvent, agentLabel: string): string {
  const lines: string[] = [];
  lines.push(`ESCALATION from ${agentLabel}`);
  lines.push(`Reason: ${event.reason}`);
  if (event.context.confidenceScore !== undefined) {
    lines.push(`Confidence: ${event.context.confidenceScore}`);
  }
  lines.push("");
  lines.push("Context:");
  lines.push(formatConversationHistory(event.context.conversationHistory));
  lines.push("");
  lines.push("Agent's reasoning:");
  lines.push(event.context.agentReasoning);

  if (event.context.suggestedReply) {
    lines.push("");
    lines.push("Suggested reply:");
    lines.push(`> ${event.context.suggestedReply}`);
  }

  if (event.context.suggestedActions.length > 0) {
    lines.push("");
    lines.push("Suggested actions:");
    for (const action of event.context.suggestedActions) {
      lines.push(`- ${action}`);
    }
  }

  return lines.join("\n");
}

function buildButtons(hasSuggestedReply: boolean, escalationId: string): ActionButton[] {
  const buttons: ActionButton[] = [];

  if (hasSuggestedReply) {
    buttons.push({
      label: "Use Suggested Reply",
      callbackData: `esc:use_suggested_reply:${escalationId}`,
      style: "primary",
    });
  }

  buttons.push({
    label: "Reply to Customer",
    callbackData: `esc:reply_to_customer:${escalationId}`,
    style: "primary",
  });

  buttons.push({
    label: "Override Agent",
    callbackData: `esc:override_agent:${escalationId}`,
    style: "danger",
  });

  buttons.push({
    label: "Dismiss",
    callbackData: `esc:dismiss:${escalationId}`,
    style: "default",
  });

  return buttons;
}

export class EscalationManager {
  private scheduler = new TimeoutScheduler();

  async create(
    ctx: PluginContext,
    event: EscalationCreatedEvent,
    adapter: PlatformAdapter,
  ): Promise<void> {
    const escalationChatId = ctx.config.get("escalationChatId");
    if (!escalationChatId) {
      throw new Error("escalationChatId not configured");
    }

    const agentLabel = adapter.formatAgentLabel(event.agentId);
    const text = buildEscalationText(event, agentLabel);
    const buttons = buildButtons(!!event.context.suggestedReply, event.escalationId);

    const messageRef = await adapter.sendButtons(
      escalationChatId,
      undefined,
      text,
      buttons,
    );

    const stored: StoredEscalation = {
      escalationId: event.escalationId,
      agentId: event.agentId,
      companyId: event.companyId,
      reason: event.reason,
      context: event.context,
      timeout: event.timeout,
      messageRef,
      createdAt: Date.now(),
      status: "pending",
    };

    await ctx.state.set(stateKey(event.escalationId), stored);

    ctx.emit("escalation.created", {
      escalationId: event.escalationId,
      agentId: event.agentId,
      reason: event.reason,
    });

    const timeoutMs = event.timeout.durationMs ?? 900000;
    this.scheduler.schedule(event.escalationId, timeoutMs, () => {
      void this.checkTimeouts(ctx, adapter);
    });
  }

  async respond(
    ctx: PluginContext,
    escalationId: string,
    responderId: string,
    responseText: string,
    action: EscalationResponseAction,
    adapter: PlatformAdapter,
  ): Promise<void> {
    const stored = (await ctx.state.get(stateKey(escalationId))) as StoredEscalation | null;
    if (!stored || stored.status === "resolved") {
      return;
    }

    ctx.emit("escalation.responded", {
      escalationId,
      responderId,
      responseText,
      action,
    });

    const resolution = action === "dismiss" ? "dismissed" : action === "override_agent" ? "overridden" : "responded";

    await adapter.editMessage(
      stored.messageRef,
      `[RESOLVED - ${resolution}] ${responseText}`,
      [],
    );

    await this.resolve(ctx, escalationId, resolution);
  }

  async checkTimeouts(ctx: PluginContext, adapter: PlatformAdapter): Promise<void> {
    const keys = await ctx.state.list("esc_");
    const now = Date.now();

    for (const key of keys) {
      const stored = (await ctx.state.get(key)) as StoredEscalation | null;
      if (!stored || stored.status === "resolved") {
        continue;
      }

      const expiresAt = stored.createdAt + (stored.timeout.durationMs ?? 900000);
      if (expiresAt > now) {
        continue;
      }

      const actionTaken = stored.timeout.defaultAction;

      ctx.emit("escalation.timed_out", {
        escalationId: stored.escalationId,
        actionTaken,
      });

      await adapter.editMessage(
        stored.messageRef,
        `[TIMED OUT - ${actionTaken}]`,
        [],
      );

      await this.resolve(ctx, stored.escalationId, "timed_out");
    }
  }

  async resolve(
    ctx: PluginContext,
    escalationId: string,
    resolution: EscalationResolution,
  ): Promise<void> {
    const stored = (await ctx.state.get(stateKey(escalationId))) as StoredEscalation | null;
    if (!stored) {
      return;
    }

    this.scheduler.cancel(escalationId);

    const durationMs = Date.now() - stored.createdAt;
    stored.status = "resolved";
    stored.resolution = resolution;
    await ctx.state.set(stateKey(escalationId), stored);

    ctx.emit("escalation.resolved", {
      escalationId,
      resolution,
      durationMs,
    });
  }
}
