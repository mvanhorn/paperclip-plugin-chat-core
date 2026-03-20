export interface ChatSession {
  sessionId: string;
  agentId: string;
  agentName: string;
  agentDisplayName: string;
  transport: "native" | "acp";
  spawnedAt: string;
  status: "active" | "paused" | "waiting_approval" | "waiting_escalation";
  lastActivityAt: string;
}

export type RoutingDecision =
  | { type: "single"; session: ChatSession; reason: string }
  | { type: "broadcast"; sessions: ChatSession[]; reason: string }
  | { type: "queued"; reason: string };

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
