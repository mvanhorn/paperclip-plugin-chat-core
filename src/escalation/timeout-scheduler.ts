export class TimeoutScheduler {
  private timers: Map<string, ReturnType<typeof setTimeout>> = new Map();

  schedule(
    escalationId: string,
    durationMs: number,
    callback: () => void,
  ): void {
    this.cancel(escalationId);
    const timer = setTimeout(callback, durationMs);
    this.timers.set(escalationId, timer);
  }

  cancel(escalationId: string): void {
    const timer = this.timers.get(escalationId);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(escalationId);
    }
  }

  has(escalationId: string): boolean {
    return this.timers.has(escalationId);
  }

  cancelAll(): void {
    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();
  }
}
