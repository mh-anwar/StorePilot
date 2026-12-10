// The Claude draft can't hang the merchant's request: 45 s in total, then the template.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  AI_ATTEMPT_TIMEOUT_MS,
  AI_MAX_RETRIES,
  AI_TOTAL_TIMEOUT_MS,
  draftWithClaude,
  MODEL_PRO,
  setAnthropicClient,
  type MessagesClient,
} from "../../app/lib/disputes/draft/ai.server";
import { assess } from "../../app/lib/disputes/evidence";
import { makeDispute, makeSnapshot } from "../fixtures/disputes";

const dispute = makeDispute({ reason: "FRAUDULENT" });
const snapshot = makeSnapshot();
const ctx = { dispute, snapshot, assessment: assess(dispute, snapshot), shopName: "Canvas Store" };

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  setAnthropicClient(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("caps the whole call at 45 s with one retry", () => {
  expect(AI_TOTAL_TIMEOUT_MS).toBe(45_000);
  expect(AI_MAX_RETRIES).toBe(1);
  expect(AI_ATTEMPT_TIMEOUT_MS).toBeLessThanOrEqual(AI_TOTAL_TIMEOUT_MS);
});

it("gives up after the total time even if the client never answers or honours the signal", async () => {
  const parse = vi.fn(() => new Promise(() => {}));
  setAnthropicClient({ beta: { messages: { parse } } } as unknown as MessagesClient);
  const result = draftWithClaude(ctx, MODEL_PRO);
  await vi.advanceTimersByTimeAsync(AI_TOTAL_TIMEOUT_MS - 1);
  let settled = false;
  void result.then(() => (settled = true));
  await Promise.resolve();
  expect(settled).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(await result).toBeNull();
  expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/timed out/));
});

it("passes an abort signal, the retry count and the per-attempt timeout to the SDK, and aborts on timeout", async () => {
  let signal: AbortSignal | undefined;
  const parse = vi.fn((_params: unknown, options: { signal: AbortSignal; maxRetries: number; timeout: number }) => {
    signal = options.signal;
    return new Promise((_, reject) => options.signal.addEventListener("abort", () => reject(new Error("aborted"))));
  });
  setAnthropicClient({ beta: { messages: { parse } } } as unknown as MessagesClient);
  const result = draftWithClaude(ctx, MODEL_PRO);
  expect(parse.mock.calls[0][1]).toMatchObject({ maxRetries: AI_MAX_RETRIES, timeout: AI_ATTEMPT_TIMEOUT_MS });
  await vi.advanceTimersByTimeAsync(AI_TOTAL_TIMEOUT_MS);
  expect(await result).toBeNull();
  expect(signal?.aborted).toBe(true);
});

it("a fast answer clears the timer", async () => {
  const parse = vi.fn().mockResolvedValue({ stop_reason: "refusal", parsed_output: null });
  setAnthropicClient({ beta: { messages: { parse } } } as unknown as MessagesClient);
  expect(await draftWithClaude(ctx, MODEL_PRO)).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
});
