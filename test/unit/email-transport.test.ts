// The Resend transport: idempotency header, retries on rate limits and server
// errors, already-sent detection, and permanent vs retryable failures.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { oneLine, resendTransport, setEmailSleep } from "../../app/lib/alerts/email.server";

const msg = { to: "owner@example.com", subject: "Chargeback on #1\ndue", text: "Hi", idempotencyKey: "alert/s/abc" };
const reply = (status: number, body: unknown = {}, headers: Record<string, string> = {}) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers });

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  process.env.RESEND_API_KEY = "re_test";
  process.env.ALERTS_FROM_EMAIL = "StorePilot <alerts@example.com>";
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  setEmailSleep(async () => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  setEmailSleep(null);
  delete process.env.RESEND_API_KEY;
  delete process.env.ALERTS_FROM_EMAIL;
});

describe("resend transport", () => {
  it("sends the idempotency key and a one-line subject", async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { id: "em_1" }));
    expect(await resendTransport(msg)).toEqual({ sent: true, id: "em_1" });
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers["Idempotency-Key"]).toBe("alert/s/abc");
    expect(JSON.parse(init.body)).toMatchObject({ subject: "Chargeback on #1 due", to: ["owner@example.com"] });
    expect(init.signal).toBeDefined();
  });

  it("retries rate limits and server errors, then gives up", async () => {
    fetchMock.mockResolvedValueOnce(reply(429, "slow down", { "retry-after": "1" })).mockResolvedValueOnce(reply(200, { id: "em_2" }));
    expect(await resendTransport(msg)).toMatchObject({ sent: true, id: "em_2" });
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(reply(503, "down"));
    expect(await resendTransport(msg)).toMatchObject({ sent: false, permanent: false });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("treats a reused idempotency key as already sent", async () => {
    fetchMock.mockResolvedValueOnce(reply(409, { name: "invalid_idempotent_request" }));
    expect(await resendTransport(msg)).toEqual({ sent: true, duplicate: true });
    fetchMock.mockResolvedValueOnce(reply(409, { name: "concurrent_idempotent_requests" }));
    expect(await resendTransport(msg)).toMatchObject({ sent: false });
  });

  it("marks validation errors permanent and auth errors retryable", async () => {
    fetchMock.mockResolvedValueOnce(reply(422, { name: "validation_error" }));
    expect(await resendTransport(msg)).toMatchObject({ sent: false, permanent: true, problem: "address" });
    fetchMock.mockResolvedValueOnce(reply(403, { name: "invalid_api_key" }));
    // Retryable, but the merchant is told it's on our side, not their address.
    expect(await resendTransport(msg)).toMatchObject({ sent: false, permanent: false, problem: "config" });
  });

  it("doesn't call out without configuration", async () => {
    delete process.env.RESEND_API_KEY;
    expect(await resendTransport(msg)).toMatchObject({ sent: false, reason: "email not configured" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("oneLine", () => {
  it("collapses newlines and tabs", () => {
    expect(oneLine(" Juniper\r\nTrail\t Co ")).toBe("Juniper Trail Co");
  });
});
