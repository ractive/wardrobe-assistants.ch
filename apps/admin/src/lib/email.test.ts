// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mail-provider selection (ADR-027): which service sendEmail /
// sendTemplatedBatch hand a mail to, what they send, and what a refusal logs.
// The env is a mutable stand-in so each test picks the provider and keys.
const { mockEnv, resendSend, resendBatchSend } = vi.hoisted(() => ({
  mockEnv: {} as Record<string, unknown>,
  resendSend: vi.fn(),
  resendBatchSend: vi.fn(),
}));

vi.mock("./env", () => ({ env: mockEnv }));
vi.mock("resend", () => ({
  Resend: vi.fn(function Resend() {
    return { emails: { send: resendSend }, batch: { send: resendBatchSend } };
  }),
}));

import { sendEmail, sendTemplatedBatch, splitSender } from "./email";

const SECRET = "11111111-2222-4333-8444-555555555555";
const PROJECT = "d788b63e-c945-4695-be13-4b7e7e93eed4";
const SCALEWAY_URL =
  "https://api.scaleway.com/transactional-email/v1alpha1/regions/fr-par/emails";

const mail = {
  to: "customer@example.com",
  subject: "Your offer",
  text: "Hello",
  html: "<p>Hello</p>",
};

function setEnv(values: Record<string, unknown>) {
  for (const key of Object.keys(mockEnv)) delete mockEnv[key];
  Object.assign(mockEnv, {
    nodeEnv: "production",
    emailFrom: "Wardrobe Assistants <info@wardrobe-assistants.ch>",
    mailProvider: "resend",
    resendApiKey: undefined,
    scalewayTemSecretKey: undefined,
    scalewayTemProjectId: undefined,
    ...values,
  });
}

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  resendSend.mockReset();
  resendBatchSend.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("splitSender", () => {
  it("splits a named address", () => {
    expect(
      splitSender("Wardrobe Assistants <info@wardrobe-assistants.ch>"),
    ).toEqual({
      name: "Wardrobe Assistants",
      email: "info@wardrobe-assistants.ch",
    });
  });

  it("splits a quoted name", () => {
    expect(splitSender('"Wardrobe, Assistants" <a@b.ch>')).toEqual({
      name: "Wardrobe, Assistants",
      email: "a@b.ch",
    });
  });

  it("keeps a bare address", () => {
    expect(splitSender(" admin@wardrobe-assistants.ch ")).toEqual({
      email: "admin@wardrobe-assistants.ch",
    });
  });
});

describe("sendEmail with MAIL_PROVIDER=scaleway", () => {
  beforeEach(() =>
    setEnv({
      mailProvider: "scaleway",
      scalewayTemSecretKey: SECRET,
      scalewayTemProjectId: PROJECT,
      // A Resend key beside it must not be used.
      resendApiKey: "re_unused",
    }),
  );

  it("posts the mail to Transactional Email in fr-par", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));

    await sendEmail({ ...mail, subject: "Your\r\noffer" });

    expect(resendSend).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(SCALEWAY_URL);
    expect(init.method).toBe("POST");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.headers).toEqual({
      "X-Auth-Token": SECRET,
      "Content-Type": "application/json",
    });
    expect(JSON.parse(init.body as string)).toEqual({
      from: {
        name: "Wardrobe Assistants",
        email: "info@wardrobe-assistants.ch",
      },
      to: [{ email: "customer@example.com" }],
      subject: "Your offer",
      text: "Hello",
      html: "<p>Hello</p>",
      project_id: PROJECT,
      additional_headers: [
        {
          key: "List-Unsubscribe",
          value: "<mailto:info@wardrobe-assistants.ch?subject=unsubscribe>",
        },
      ],
    });
  });

  it("leaves html out when there is none", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
    await sendEmail({ to: mail.to, subject: "s", text: "t" });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).not.toHaveProperty("html");
  });

  it("logs the status and Scaleway's error type, never its message or the address", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockResolvedValue(
      Response.json(
        {
          type: "invalid_arguments",
          message: "customer@example.com is not a valid recipient",
        },
        { status: 400 },
      ),
    );

    await expect(sendEmail(mail)).rejects.toThrow("Email could not be sent.");

    expect(error).toHaveBeenCalledWith("[email] Scaleway send failed", {
      status: 400,
      type: "invalid_arguments",
      to: "c*******@example.com",
    });
    expect(JSON.stringify(error.mock.calls)).not.toContain(
      "customer@example.com",
    );
  });

  it("drops an error type that is not one lower-case word", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockResolvedValue(
      Response.json({ type: "Bad <customer@example.com>" }, { status: 403 }),
    );

    await expect(sendEmail(mail)).rejects.toThrow("Email could not be sent.");
    expect(error).toHaveBeenCalledWith("[email] Scaleway send failed", {
      status: 403,
      to: "c*******@example.com",
    });
  });

  it("throws the generic error when Scaleway cannot be reached", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));

    await expect(sendEmail(mail)).rejects.toThrow("Email could not be sent.");
    expect(error).toHaveBeenCalledWith("[email] Scaleway send threw", {
      name: "TypeError",
      to: "c*******@example.com",
    });
  });

  it("gives up on a stalled Scaleway with the generic error", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockRejectedValue(
      new DOMException(
        "The operation was aborted due to timeout",
        "TimeoutError",
      ),
    );

    await expect(sendEmail(mail)).rejects.toThrow("Email could not be sent.");
    expect(error).toHaveBeenCalledWith("[email] Scaleway send threw", {
      name: "TimeoutError",
      to: "c*******@example.com",
    });
  });

  it("throws, naming the missing setting, outside development", async () => {
    setEnv({ mailProvider: "scaleway", scalewayTemSecretKey: SECRET });
    await expect(sendEmail(mail)).rejects.toThrow(
      "SCALEWAY_TEM_PROJECT_ID is required to send email",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("logs the mail instead in development without the key, never falling back to Resend", async () => {
    setEnv({
      nodeEnv: "development",
      mailProvider: "scaleway",
      resendApiKey: "re_123",
    });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    await sendEmail(mail);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(resendSend).not.toHaveBeenCalled();
    expect(log.mock.calls[0]?.[0]).toContain(
      "dev email (SCALEWAY_TEM_SECRET_KEY unset)",
    );
  });
});

describe("sendEmail with MAIL_PROVIDER=resend (the default)", () => {
  it("sends through Resend and not Scaleway, even with Scaleway's values set", async () => {
    setEnv({
      resendApiKey: "re_123",
      scalewayTemSecretKey: SECRET,
      scalewayTemProjectId: PROJECT,
    });
    resendSend.mockResolvedValue({ data: { id: "x" }, error: null });

    await sendEmail(mail);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(resendSend).toHaveBeenCalledWith({
      from: "Wardrobe Assistants <info@wardrobe-assistants.ch>",
      to: "customer@example.com",
      subject: "Your offer",
      text: "Hello",
      html: "<p>Hello</p>",
      headers: {
        "List-Unsubscribe":
          "<mailto:info@wardrobe-assistants.ch?subject=unsubscribe>",
      },
    });
  });

  it("logs the mail in development without RESEND_API_KEY", async () => {
    setEnv({ nodeEnv: "development" });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await sendEmail(mail);
    expect(resendSend).not.toHaveBeenCalled();
    expect(log.mock.calls[0]?.[0]).toContain(
      "dev email (RESEND_API_KEY unset)",
    );
  });
});

describe("sendTemplatedBatch with MAIL_PROVIDER=scaleway", () => {
  const recipients = [
    { to: "a@example.com", params: { resetUrl: "https://x.test/a" } },
    { to: "b@example.com", params: { resetUrl: "https://x.test/b" } },
    { to: "c@example.com", params: { resetUrl: "https://x.test/c" } },
  ];

  beforeEach(() =>
    setEnv({
      mailProvider: "scaleway",
      scalewayTemSecretKey: SECRET,
      scalewayTemProjectId: PROJECT,
    }),
  );

  it("sends one request per recipient and counts each outcome", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock
      .mockResolvedValueOnce(new Response("{}", { status: 200 }))
      .mockResolvedValueOnce(
        Response.json({ type: "quotas_exceeded" }, { status: 429 }),
      )
      .mockResolvedValueOnce(new Response("{}", { status: 200 }));

    const result = await sendTemplatedBatch("passwordReset", recipients);

    expect(result).toEqual({ sent: 2, failed: 1 });
    expect(resendBatchSend).not.toHaveBeenCalled();
    const sentTo = fetchMock.mock.calls.map(
      ([, init]) => JSON.parse((init as RequestInit).body as string).to,
    );
    expect(sentTo).toEqual([
      [{ email: "a@example.com" }],
      [{ email: "b@example.com" }],
      [{ email: "c@example.com" }],
    ]);
  });
});
