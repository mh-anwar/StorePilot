// The demo's guided tour: four steps from the inbox to a decided dispute.
// Progress comes from the visitor's own demo store (what they have edited,
// submitted, and what the bank decided), never from a separate record, so
// "Start over" also starts the tour over. Pure and safe for client code.

export const TOUR_COOKIE = "sp_tour";

/** What the layout loader reads from the visitor's demo store. */
export interface TourFacts {
  /** The open dispute the tour points at: the soonest due one worth fighting. */
  urgentDisputeId: string | null;
  urgentLabel: string | null;
  /** The visitor chose Fight or Accept, edited, or saved a draft on any dispute. */
  worked: boolean;
  /** The visitor edited a draft or saved one to Shopify. */
  edited: boolean;
  /** The visitor submitted a response. */
  submitted: boolean;
  /** A response the visitor submitted has been decided: its outcome. */
  outcome: "WON" | "LOST" | null;
  /** The visitor has opened a dispute page in this store (so leaving it doesn't undo step 1). */
  opened?: boolean;
  /** The dispute page the visitor opened last, for the later steps' links. */
  lastDisputeId?: string | null;
}

export type StepKey = "open" | "read" | "draft" | "submit";
export type StepState = "done" | "current" | "todo";

export interface TourStep {
  key: StepKey;
  title: string;
  help: string;
  state: StepState;
  /** Link for the step: the dispute to work on, unless the visitor is already on it. */
  href?: string;
}

export interface Tour {
  steps: TourStep[];
  /** Index of the current step, or null when every step is done. */
  current: number | null;
  done: boolean;
  /** The current step's extra action: after submitting, let the bank decide. */
  showDecide: boolean;
  outcome: "WON" | "LOST" | null;
}

/** The dispute id in a /demo/disputes/<id> path, if any. */
export function disputeIdFromPath(pathname: string): string | null {
  return /^\/demo\/disputes\/([^/]+)\/?$/.exec(pathname)?.[1] ?? null;
}

/**
 * Works out the tour from the store facts and the page being viewed. A step is
 * done once it or any later step is done, so skipping ahead never leaves an
 * earlier step unticked.
 */
export function tourFor(facts: TourFacts, pathname: string): Tour {
  const viewing = disputeIdFromPath(pathname);
  const decided = facts.outcome !== null;
  const submitted = facts.submitted || decided;
  const edited = facts.edited || submitted;
  const read = facts.worked || edited;
  // Sticky: once any dispute has been opened, looking around elsewhere doesn't send the tour back to step 1.
  const opened = Boolean(viewing) || Boolean(facts.opened) || read;
  const done = [opened, read, edited, decided];
  const firstOpen = done.indexOf(false);
  const current = firstOpen < 0 ? null : firstOpen;
  const linkTo = (id: string | null | undefined) => (id && id !== viewing ? `/demo/disputes/${id}` : undefined);
  const urgentHref = linkTo(facts.urgentDisputeId);
  // Steps 2-4 happen on the dispute being worked on: the last one opened, else the urgent one.
  const workHref = linkTo(facts.lastDisputeId ?? facts.urgentDisputeId);
  const defs: Array<Omit<TourStep, "state">> = [
    {
      key: "open",
      title: facts.urgentLabel ? `Open the most urgent dispute (${facts.urgentLabel})` : "Open the most urgent dispute",
      help: "Disputes are sorted by deadline. StorePilot has already gathered the evidence.",
      href: urgentHref,
    },
    {
      key: "read",
      title: "Read the recommendation and the evidence",
      help: "The score says how strong the case is. Fight or Accept records your call.",
      href: workHref,
    },
    {
      key: "draft",
      title: "Edit the draft response",
      help: "StorePilot wrote it from the evidence. Change anything, then save.",
      href: workHref,
    },
    {
      key: "submit",
      title: submitted ? "Now skip ahead: the bank decides" : "Submit it, then skip ahead to the bank's decision",
      help: submitted
        ? "In real life this takes weeks. Strong cases win."
        : "Submit sends the response to the bank (here, a pretend Shopify).",
      href: submitted ? undefined : workHref,
    },
  ];
  const steps = defs.map((d, i) => ({ ...d, state: (done[i] ? "done" : i === current ? "current" : "todo") as StepState }));
  return { steps, current, done: current === null, showDecide: submitted && !decided, outcome: facts.outcome };
}

/** Whether the tour cookie says the visitor closed the tour. */
export function tourHidden(cookieHeader: string | null): boolean {
  if (!cookieHeader) return false;
  return cookieHeader.split(";").some((part) => part.trim() === `${TOUR_COOKIE}=off`);
}

/** Set-Cookie for closing (hidden=true) or reopening the tour. */
export function tourCookieHeader(hidden: boolean, secure: boolean): string {
  return [
    `${TOUR_COOKIE}=${hidden ? "off" : ""}`,
    "Path=/",
    `Max-Age=${hidden ? 30 * 24 * 60 * 60 : 0}`,
    "HttpOnly",
    "SameSite=Lax",
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}
