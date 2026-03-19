import type { PlatformAdapter } from "../platform-adapter.js";

const TURN_TIMEOUT_MS = 30_000;

interface TurnHolder {
  sessionId: string;
  startedAt: number;
}

interface QueuedMessage {
  sessionId: string;
  text: string;
}

export class OutputSequencer {
  private turns: Map<string, TurnHolder> = new Map();
  private queues: Map<string, QueuedMessage[]> = new Map();

  private threadKey(chatId: string, threadId: string): string {
    return `${chatId}:${threadId}`;
  }

  async acquireTurn(
    chatId: string,
    threadId: string,
    sessionId: string,
  ): Promise<boolean> {
    const key = this.threadKey(chatId, threadId);
    const current = this.turns.get(key);

    if (!current) {
      this.turns.set(key, { sessionId, startedAt: Date.now() });
      return true;
    }

    if (current.sessionId === sessionId) {
      return true;
    }

    if (Date.now() - current.startedAt > TURN_TIMEOUT_MS) {
      this.turns.set(key, { sessionId, startedAt: Date.now() });
      return true;
    }

    return false;
  }

  releaseTurn(chatId: string, threadId: string, sessionId: string): void {
    const key = this.threadKey(chatId, threadId);
    const current = this.turns.get(key);
    if (current && current.sessionId === sessionId) {
      this.turns.delete(key);
    }
  }

  enqueue(chatId: string, threadId: string, sessionId: string, text: string): void {
    const key = this.threadKey(chatId, threadId);
    const queue = this.queues.get(key) ?? [];
    queue.push({ sessionId, text });
    this.queues.set(key, queue);
  }

  async flush(
    chatId: string,
    threadId: string,
    adapter: PlatformAdapter,
    agentLabels: Map<string, string>,
  ): Promise<void> {
    const key = this.threadKey(chatId, threadId);
    const queue = this.queues.get(key);
    if (!queue || queue.length === 0) {
      return;
    }

    for (const item of queue) {
      const label = agentLabels.get(item.sessionId) ?? item.sessionId;
      const prefixed = `${adapter.formatAgentLabel(label)} ${item.text}`;
      await adapter.sendText(chatId, threadId, prefixed);
    }

    this.queues.delete(key);
  }

  hasTurn(chatId: string, threadId: string, sessionId: string): boolean {
    const key = this.threadKey(chatId, threadId);
    const current = this.turns.get(key);
    return current !== undefined && current.sessionId === sessionId;
  }

  getCurrentHolder(chatId: string, threadId: string): string | null {
    const key = this.threadKey(chatId, threadId);
    const current = this.turns.get(key);
    return current?.sessionId ?? null;
  }
}
