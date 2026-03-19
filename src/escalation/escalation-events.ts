import type { ThreadMessage } from "../types.js";

export type EscalationReason =
  | "low_confidence"
  | "explicit_request"
  | "sensitive_topic"
  | "policy_violation"
  | "repeated_failure"
  | "high_value_customer"
  | "custom";

export type EscalationDefaultAction =
  | "use_suggested_reply"
  | "dismiss"
  | "notify_only";

export type EscalationResponseAction =
  | "reply_to_customer"
  | "use_suggested_reply"
  | "override_agent"
  | "dismiss";

export type EscalationResolution =
  | "responded"
  | "timed_out"
  | "dismissed"
  | "overridden";

export interface EscalationContext {
  conversationHistory: ThreadMessage[];
  agentReasoning: string;
  confidenceScore?: number;
  suggestedActions: string[];
  suggestedReply?: string;
  relatedEntityId?: string;
  relatedEntityType?: string;
}

export interface EscalationTimeout {
  durationMs: number;
  defaultAction: EscalationDefaultAction;
  defaultActionConfig?: Record<string, unknown>;
}

export interface EscalationCreatedEvent {
  escalationId: string;
  agentId: string;
  companyId: string;
  reason: EscalationReason;
  context: EscalationContext;
  timeout: EscalationTimeout;
}

export interface EscalationRespondedEvent {
  escalationId: string;
  responderId: string;
  responseText: string;
  action: EscalationResponseAction;
}

export interface EscalationTimedOutEvent {
  escalationId: string;
  actionTaken: EscalationDefaultAction;
}

export interface EscalationResolvedEvent {
  escalationId: string;
  resolution: EscalationResolution;
  durationMs: number;
}
