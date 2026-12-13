// @vitest-environment node
import { describe, expect, it } from "vitest";
import { envSchema } from "./env";

const PROD_SECRET = "a".repeat(64);
const REMOTE_DB = "libsql://example.turso.io";
const LOCAL_DB = "file:./dev.db";

const baseDev = {
  NODE_ENV: "development",
  DATABASE_URL: LOCAL_DB,
  BETTER_AUTH_SECRET: "dev-secret-not-used-in-prod",
  BETTER_AUTH_URL: "http://localhost:3000",
  EMAIL_FROM: "Wardrobe Assistants <info@wardrobe-assistants.ch>",
};

const baseProd = {
  NODE_ENV: "production",
  DATABASE_URL: REMOTE_DB,
  DATABASE_AUTH_TOKEN: "token",
  BETTER_AUTH_SECRET: PROD_SECRET,
  BETTER_AUTH_URL: "https://admin.wardrobe-assistants.ch",
  EMAIL_FROM: "Wardrobe Assistants <info@wardrobe-assistants.ch>",
  RESEND_API_KEY: "re_123",
};

function firstMessageFor(
  result: ReturnType<typeof envSchema.safeParse>,
  path: string,
) {
  if (result.success) return null;
  return result.error.issues.find((i) => i.path.join(".") === path)?.message;
}

function messagesFor(
  result: ReturnType<typeof envSchema.safeParse>,
  path: string,
) {
  if (result.success) return [];
  return result.error.issues
    .filter((i) => i.path.join(".") === path)
    .map((i) => i.message);
}

describe("env schema", () => {
  it("accepts a valid dev shape", () => {
    expect(envSchema.safeParse(baseDev).success).toBe(true);
  });

  it("accepts a valid prod shape", () => {
    expect(envSchema.safeParse(baseProd).success).toBe(true);
  });

  it("requires DATABASE_URL", () => {
    const r = envSchema.safeParse({ ...baseDev, DATABASE_URL: "" });
    expect(r.success).toBe(false);
  });

  it("rejects dev with a remote DATABASE_URL", () => {
    const r = envSchema.safeParse({ ...baseDev, DATABASE_URL: REMOTE_DB });
    expect(r.success).toBe(false);
    expect(firstMessageFor(r, "DATABASE_URL")).toMatch(/dev must use/);
  });

  it("rejects prod with a file: DATABASE_URL", () => {
    const r = envSchema.safeParse({ ...baseProd, DATABASE_URL: LOCAL_DB });
    expect(r.success).toBe(false);
    expect(firstMessageFor(r, "DATABASE_URL")).toMatch(/prod must use/);
  });

  it("rejects prod with a short BETTER_AUTH_SECRET", () => {
    const r = envSchema.safeParse({
      ...baseProd,
      BETTER_AUTH_SECRET: "short",
    });
    expect(r.success).toBe(false);
    expect(firstMessageFor(r, "BETTER_AUTH_SECRET")).toMatch(/64 hex chars/);
  });

  it("rejects prod with a 64-char non-hex BETTER_AUTH_SECRET", () => {
    const r = envSchema.safeParse({
      ...baseProd,
      BETTER_AUTH_SECRET: "z".repeat(64),
    });
    expect(r.success).toBe(false);
    expect(firstMessageFor(r, "BETTER_AUTH_SECRET")).toMatch(/64 hex chars/);
  });

  it("rejects prod with the .env.example placeholder secret", () => {
    const r = envSchema.safeParse({
      ...baseProd,
      BETTER_AUTH_SECRET: "replace-with-32-byte-hex".padEnd(64, "x"),
    });
    expect(r.success).toBe(false);
    expect(messagesFor(r, "BETTER_AUTH_SECRET")).toEqual(
      expect.arrayContaining([expect.stringMatching(/placeholder/)]),
    );
  });

  it("rejects prod missing RESEND_API_KEY", () => {
    const r = envSchema.safeParse({
      ...baseProd,
      RESEND_API_KEY: undefined,
    });
    expect(r.success).toBe(false);
    expect(firstMessageFor(r, "RESEND_API_KEY")).toMatch(
      /required in production \(MAIL_PROVIDER=resend\)/,
    );
  });

  it("allows test env without the file: tripwire", () => {
    const r = envSchema.safeParse({
      ...baseDev,
      NODE_ENV: "test",
      DATABASE_URL: ":memory:",
    });
    expect(r.success).toBe(true);
  });

  describe("MAIL_PROVIDER=scaleway (ADR-027)", () => {
    const SECRET = "11111111-2222-4333-8444-555555555555";
    const PROJECT = "d788b63e-c945-4695-be13-4b7e7e93eed4";
    const scalewayProd = {
      ...baseProd,
      RESEND_API_KEY: undefined,
      MAIL_PROVIDER: "scaleway",
      SCALEWAY_TEM_SECRET_KEY: SECRET,
      SCALEWAY_TEM_PROJECT_ID: PROJECT,
    };

    it("accepts prod with Scaleway's key and project and no Resend key", () => {
      expect(envSchema.safeParse(scalewayProd).success).toBe(true);
    });

    it("defaults to resend when MAIL_PROVIDER is unset or empty", () => {
      for (const MAIL_PROVIDER of [undefined, ""]) {
        const r = envSchema.safeParse({ ...baseDev, MAIL_PROVIDER });
        expect(r.success && r.data.MAIL_PROVIDER).toBe("resend");
      }
    });

    it("rejects an unknown MAIL_PROVIDER", () => {
      const r = envSchema.safeParse({ ...baseDev, MAIL_PROVIDER: "sendgrid" });
      expect(r.success).toBe(false);
      expect(messagesFor(r, "MAIL_PROVIDER")).not.toEqual([]);
    });

    it.each(["SCALEWAY_TEM_SECRET_KEY", "SCALEWAY_TEM_PROJECT_ID"])(
      "rejects prod with MAIL_PROVIDER=scaleway and no %s",
      (key) => {
        for (const missing of [undefined, ""]) {
          const r = envSchema.safeParse({ ...scalewayProd, [key]: missing });
          expect(r.success).toBe(false);
          expect(firstMessageFor(r, key)).toMatch(
            /required in production \(MAIL_PROVIDER=scaleway\)/,
          );
        }
      },
    );

    it("does not let a Resend key stand in for Scaleway's", () => {
      const r = envSchema.safeParse({
        ...scalewayProd,
        RESEND_API_KEY: "re_123",
        SCALEWAY_TEM_SECRET_KEY: undefined,
      });
      expect(r.success).toBe(false);
    });

    it("ignores Scaleway's values while MAIL_PROVIDER is unset", () => {
      const withoutResend = envSchema.safeParse({
        ...scalewayProd,
        MAIL_PROVIDER: undefined,
      });
      expect(withoutResend.success).toBe(false);
      expect(firstMessageFor(withoutResend, "RESEND_API_KEY")).toMatch(
        /required in production \(MAIL_PROVIDER=resend\)/,
      );
    });

    it("rejects an access key pasted as the secret key, without echoing it", () => {
      const accessKey = "SCWXXXXXXXXXXXXXXXXX";
      const r = envSchema.safeParse({
        ...scalewayProd,
        SCALEWAY_TEM_SECRET_KEY: accessKey,
      });
      expect(r.success).toBe(false);
      const message = firstMessageFor(r, "SCALEWAY_TEM_SECRET_KEY");
      expect(message).toMatch(/secret key \(a UUID\)/);
      expect(message).not.toContain(accessKey);
    });

    it("ignores a malformed Scaleway value while Resend is chosen", () => {
      const r = envSchema.safeParse({
        ...baseProd,
        SCALEWAY_TEM_SECRET_KEY: "SCWXXXXXXXXXXXXXXXXX",
        SCALEWAY_TEM_PROJECT_ID: "wardrobe",
      });
      expect(r.success).toBe(true);
    });

    it("checks the UUID shape in dev too once Scaleway is chosen", () => {
      const r = envSchema.safeParse({
        ...baseDev,
        MAIL_PROVIDER: "scaleway",
        SCALEWAY_TEM_SECRET_KEY: "SCWXXXXXXXXXXXXXXXXX",
      });
      expect(r.success).toBe(false);
      expect(firstMessageFor(r, "SCALEWAY_TEM_SECRET_KEY")).toMatch(/UUID/);
    });

    it("rejects a project id that is not a UUID", () => {
      const r = envSchema.safeParse({
        ...scalewayProd,
        SCALEWAY_TEM_PROJECT_ID: "wardrobe",
      });
      expect(r.success).toBe(false);
      expect(firstMessageFor(r, "SCALEWAY_TEM_PROJECT_ID")).toMatch(/UUID/);
    });

    it("lets dev run with MAIL_PROVIDER=scaleway and no key (mail is logged)", () => {
      expect(
        envSchema.safeParse({ ...baseDev, MAIL_PROVIDER: "scaleway" }).success,
      ).toBe(true);
    });
  });

  it("treats RESEND_API_KEY as optional in dev", () => {
    const { RESEND_API_KEY: _omit, ...withoutResend } = {
      ...baseDev,
      RESEND_API_KEY: undefined,
    } as Record<string, string | undefined>;
    expect(envSchema.safeParse(withoutResend).success).toBe(true);
  });
});
