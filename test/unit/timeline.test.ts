import { describe, expect, it } from "vitest";
import { disputeTimeline, type TimelineActivity } from "../../app/lib/disputes/timeline";

const now = new Date("2026-12-03T12:00:00Z");
const act = (id: string, kind: string, createdAt: string, actor: string | null = "system"): TimelineActivity => ({
  id,
  kind,
  message: `${kind} message`,
  actor,
  createdAt,
});

describe("disputeTimeline", () => {
  it("tells an open dispute's story oldest first, with the deadline last", () => {
    const t = disputeTimeline(
      {
        status: "NEEDS_RESPONSE",
        initiatedAt: "2026-11-28T09:00:00Z",
        evidenceDueBy: "2026-12-10T23:00:00Z",
        evidenceSentOn: null,
        finalizedOn: null,
      },
      [
        act("a2", "drafted", "2026-11-29T10:00:00Z"),
        act("a1", "pack_built", "2026-11-28T10:00:00Z"),
        act("a0", "dispute_opened", "2026-11-28T09:05:00Z"),
        act("a3", "edited", "2026-11-30T10:00:00Z", "owner@example.com"),
      ],
      now,
    );
    expect(t.map((e) => e.id)).toEqual(["opened", "a1", "a2", "a3", "due"]);
    expect(t.at(-1)).toMatchObject({ upcoming: true, text: "Evidence due", tone: "warning" });
    expect(t.find((e) => e.id === "a3")!.actor).toBe("owner@example.com");
    expect(t.find((e) => e.id === "a1")!.actor).toBeNull();
  });

  it("flags a deadline that passed with no response", () => {
    const t = disputeTimeline(
      { status: "NEEDS_RESPONSE", initiatedAt: "2026-11-01T00:00:00Z", evidenceDueBy: "2026-12-01T00:00:00Z", evidenceSentOn: null, finalizedOn: null },
      [],
      now,
    );
    expect(t.find((e) => e.id === "due")).toMatchObject({ tone: "critical", upcoming: false });
  });

  it("shows sent and closed milestones for a won dispute and drops the duplicate outcome event", () => {
    const t = disputeTimeline(
      {
        status: "WON",
        initiatedAt: "2026-09-01T00:00:00Z",
        evidenceDueBy: "2026-09-20T00:00:00Z",
        evidenceSentOn: "2026-09-10T00:00:00Z",
        finalizedOn: "2026-11-01T00:00:00Z",
      },
      [act("o", "outcome", "2026-11-01T01:00:00Z"), act("s", "submitted", "2026-09-10T00:00:01Z", "staff@example.com")],
      now,
    );
    expect(t.map((e) => e.id)).toEqual(["opened", "sent", "s", "closed"]);
    expect(t.find((e) => e.id === "closed")).toMatchObject({ text: "Closed: you won", tone: "success" });
  });

  it("keeps the deadline for a lost dispute nobody answered", () => {
    const t = disputeTimeline(
      { status: "LOST", initiatedAt: "2026-09-01T00:00:00Z", evidenceDueBy: "2026-09-20T00:00:00Z", evidenceSentOn: null, finalizedOn: "2026-09-21T00:00:00Z" },
      [],
      now,
    );
    expect(t.map((e) => e.id)).toEqual(["opened", "due", "closed"]);
    expect(t.find((e) => e.id === "closed")!.tone).toBe("critical");
  });
});
