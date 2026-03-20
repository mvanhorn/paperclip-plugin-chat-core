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

export interface WatchCondition {
  watchId: string;
  agentId: string;
  companyId: string;
  description: string;
  schedule: string;
  entityType: "issue" | "agent";
  filter: Record<string, unknown>;
  rule: string;
  actions: Array<{ label: string; actionType: string; config: Record<string, unknown> }>;
  enabled: boolean;
}

export interface WorkflowCommand {
  name: string;
  description: string;
  parameters: Array<{ name: string; type: string; required: boolean; description: string }>;
  steps: WorkflowStep[];
}

export type WorkflowStep =
  | { action: "fetch_issue"; issueRef: string }
  | { action: "invoke_agent"; agentId: string; promptTemplate: string }
  | { action: "http_request"; url: string; method: string; bodyTemplate: string }
  | { action: "send_message"; template: string }
  | { action: "create_issue"; titleTemplate: string; bodyTemplate: string; companyId: string }
  | { action: "wait_approval"; message: string; timeoutMs: number }
  | { action: "set_state"; key: string; valueTemplate: string };
