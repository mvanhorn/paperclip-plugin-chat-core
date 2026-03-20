import { describe, it, expect } from "vitest";
import type { ChatSession, EscalationCreatedEvent, PlatformAdapter, WorkflowCommand } from "../index";

describe("type exports", () => {
  it("exports compile correctly", () => {
    const session: ChatSession = {} as ChatSession;
    expect(session).toBeDefined();
  });
});
