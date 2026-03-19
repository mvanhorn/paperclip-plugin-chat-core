export type {
  MessageRef,
  RichBlock,
  ActionButton,
  SendOpts,
  MediaType,
  MediaMetadata,
  PlatformFileRef,
  ThreadMessage,
  IncomingMessage,
} from "./types.js";

export type { PlatformAdapter } from "./platform-adapter.js";

export type {
  EscalationReason,
  EscalationDefaultAction,
  EscalationResponseAction,
  EscalationResolution,
  EscalationContext,
  EscalationTimeout,
  EscalationCreatedEvent,
  EscalationRespondedEvent,
  EscalationTimedOutEvent,
  EscalationResolvedEvent,
} from "./escalation/escalation-events.js";

export { EscalationManager } from "./escalation/escalation-manager.js";
export type { PluginContext } from "./escalation/escalation-manager.js";

export { TimeoutScheduler } from "./escalation/timeout-scheduler.js";

export type { AgentSession } from "./multi-agent/session-registry.js";
export { SessionRegistry } from "./multi-agent/session-registry.js";

export type { RoutingDecision } from "./multi-agent/message-router.js";
export { MessageRouter } from "./multi-agent/message-router.js";

export type { HandoffEvent, HandoffResult } from "./multi-agent/handoff-protocol.js";
export { HandoffProtocol } from "./multi-agent/handoff-protocol.js";

export { OutputSequencer } from "./multi-agent/output-sequencer.js";

export type { ConversationLoop } from "./multi-agent/conversation-loop.js";
export { ConversationOrchestrator } from "./multi-agent/conversation-loop.js";
