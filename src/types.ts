export interface MessageRef {
  chatId: string;
  threadId: string | undefined;
  messageId: string;
}

export type RichBlock =
  | { type: "text"; text: string }
  | { type: "image"; url: string; alt?: string }
  | { type: "code"; code: string; lang?: string }
  | { type: "divider" };

export interface ActionButton {
  label: string;
  callbackData: string;
  style: "primary" | "danger" | "default";
}

export interface SendOpts {
  replyTo?: string;
  silent?: boolean;
}

export type MediaType = "audio" | "voice" | "image" | "document" | "video";

export interface MediaMetadata {
  type: MediaType;
  mimeType: string;
  fileSize: number;
  fileName: string;
}

export interface PlatformFileRef {
  platformId: string;
  fileId: string;
  [key: string]: unknown;
}

export interface ThreadMessage {
  author: string;
  text: string;
  timestamp: number;
  isBot: boolean;
}

export interface IncomingMessage {
  chatId: string;
  threadId: string | undefined;
  text: string;
  author: string;
  mediaAttachments?: PlatformFileRef[];
  replyToMessageId?: string;
}
