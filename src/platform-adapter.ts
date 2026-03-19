import type {
  MessageRef,
  RichBlock,
  ActionButton,
  SendOpts,
  MediaMetadata,
  PlatformFileRef,
  ThreadMessage,
} from "./types.js";

export interface PlatformAdapter {
  platformId: "telegram" | "slack" | "discord";

  sendText(
    chatId: string,
    threadId: string | undefined,
    text: string,
    opts?: SendOpts,
  ): Promise<MessageRef>;

  sendRichMessage(
    chatId: string,
    threadId: string | undefined,
    blocks: RichBlock[],
  ): Promise<MessageRef>;

  sendButtons(
    chatId: string,
    threadId: string | undefined,
    text: string,
    buttons: ActionButton[],
  ): Promise<MessageRef>;

  editMessage(
    ref: MessageRef,
    text: string,
    buttons?: ActionButton[],
  ): Promise<void>;

  downloadMedia(fileRef: PlatformFileRef): Promise<Buffer>;

  getMediaMetadata(fileRef: PlatformFileRef): MediaMetadata;

  createThread(chatId: string, title: string): Promise<string>;

  getThreadMessages(
    chatId: string,
    threadId: string,
    limit: number,
  ): Promise<ThreadMessage[]>;

  formatAgentLabel(agentName: string): string;

  formatMention(userId: string): string;

  formatCodeBlock(code: string, lang?: string): string;
}
