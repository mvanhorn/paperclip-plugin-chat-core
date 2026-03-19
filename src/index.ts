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
