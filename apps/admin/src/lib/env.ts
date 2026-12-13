import { z } from "zod";

// Centralized env loader for the admin app.
//
// Every server-side env read flows through this module so a missing or
// malformed variable surfaces as a single Zod error at boot, not as a
// confusing null-pointer the first time auth/email/db code runs.
//
// Tripwires enforce the prod/dev boundary:
//   - dev must use a local libSQL file (file:…)
//   - prod must use a remote libSQL DB (libsql://… or https://…)
//   - prod must have a 64-char hex BETTER_AUTH_SECRET (32 bytes), not the
//     placeholder string from .env.example.
//
// The `test` branch reuses dev defaults but skips the file: tripwire because
// some unit tests run against in-memory libSQL (`:memory:` shapes).

const DEV_SECRET_PLACEHOLDER = /^replace-with/i;
const HEX_64 = /^[0-9a-f]{64}$/i;
// Scaleway's secret keys and project ids are UUIDs (its SDK's `isSecretKey`,
// `isProjectId`). A pasted access key (`SCW…`) fails this.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// An empty value counts as unset, as it does for RESEND_API_KEY (`.env.example`
// ships `RESEND_API_KEY=`).
const blankIsUnset = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === "" ? undefined : value), schema);

export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "production", "test"])
      .default("development"),
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
    DATABASE_AUTH_TOKEN: z.string().optional(),
    BETTER_AUTH_SECRET: z.string().min(1, "BETTER_AUTH_SECRET is required"),
    BETTER_AUTH_URL: z.string().url("BETTER_AUTH_URL must be a valid URL"),
    EMAIL_FROM: z.string().min(1, "EMAIL_FROM is required"),
    // Which service delivers mail (ADR-027): Resend unless set to `scaleway`.
    MAIL_PROVIDER: blankIsUnset(
      z.enum(["resend", "scaleway"]).default("resend"),
    ),
    RESEND_API_KEY: z.string().optional(),
    // With MAIL_PROVIDER=scaleway: the secret key of an IAM application whose
    // policy allows only TransactionalEmailEmailApiCreate. Its UUID shape is
    // checked below, only while Scaleway is the chosen service.
    SCALEWAY_TEM_SECRET_KEY: blankIsUnset(z.string().optional()),
    // With MAIL_PROVIDER=scaleway: the Scaleway project that holds the domain.
    SCALEWAY_TEM_PROJECT_ID: blankIsUnset(z.string().optional()),
    // Only consulted by `seed:admin` / `db:reset`. Not needed for the
    // running app — left optional so dev/prod boots don't trip on absence.
    ADMIN_EMAIL: z.string().optional(),
    ADMIN_PASSWORD: z.string().optional(),
    // VAPID keys for Web Push (iter-23). All three are optional at boot:
    // push paths short-circuit (no-op + warn) when any are missing —
    // mirroring the RESEND_API_KEY dev-fallback pattern.
    // Web-push VAPID public key: ~87 base64url chars (P-256 uncompressed).
    NEXT_PUBLIC_VAPID_PUBLIC_KEY: z
      .string()
      .regex(
        /^[A-Za-z0-9_-]{80,90}$/,
        "NEXT_PUBLIC_VAPID_PUBLIC_KEY must be base64url (~87 chars)",
      )
      .optional(),
    // Web-push VAPID private key: ~43 base64url chars (P-256 scalar).
    VAPID_PRIVATE_KEY: z
      .string()
      .regex(
        /^[A-Za-z0-9_-]{40,46}$/,
        "VAPID_PRIVATE_KEY must be base64url (~43 chars)",
      )
      .optional(),
    // RFC 8292 §2.1: contact URI, must be a mailto: or https: URL.
    VAPID_SUBJECT: z
      .string()
      .regex(
        /^(mailto:|https:\/\/).+/,
        "VAPID_SUBJECT must start with mailto: or https://",
      )
      .optional(),
  })
  .superRefine((value, ctx) => {
    const { NODE_ENV, DATABASE_URL, BETTER_AUTH_SECRET, MAIL_PROVIDER } = value;

    // Scaleway's values must be UUIDs while Scaleway is the chosen service, in
    // every NODE_ENV: a pasted access key (`SCW…`) stops the boot by name,
    // never echoing the value. While Resend is chosen they are ignored, so
    // staging them ahead of the switch cannot stop a running Resend setup.
    if (MAIL_PROVIDER === "scaleway") {
      const shapes = [
        [
          "SCALEWAY_TEM_SECRET_KEY",
          "SCALEWAY_TEM_SECRET_KEY must be the API key's secret key (a UUID), not its access key",
        ],
        [
          "SCALEWAY_TEM_PROJECT_ID",
          "SCALEWAY_TEM_PROJECT_ID must be a Scaleway project id (a UUID)",
        ],
      ] as const;
      for (const [key, message] of shapes) {
        const v = value[key];
        if (v !== undefined && !UUID.test(v)) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message });
        }
      }
    }

    if (NODE_ENV === "development" && !DATABASE_URL.startsWith("file:")) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["DATABASE_URL"],
        message:
          "dev must use a local libSQL file (DATABASE_URL=file:./dev.db); refusing to boot against a remote DB.",
      });
    }

    if (NODE_ENV === "production" && DATABASE_URL.startsWith("file:")) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["DATABASE_URL"],
        message:
          "prod must use a remote libSQL DB; refusing to boot against a local file.",
      });
    }

    if (NODE_ENV === "production") {
      if (!HEX_64.test(BETTER_AUTH_SECRET)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["BETTER_AUTH_SECRET"],
          message:
            "BETTER_AUTH_SECRET must be 64 hex chars (32 bytes) in production. Generate with: openssl rand -hex 32",
        });
      }
      if (DEV_SECRET_PLACEHOLDER.test(BETTER_AUTH_SECRET)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["BETTER_AUTH_SECRET"],
          message:
            "BETTER_AUTH_SECRET still matches the .env.example placeholder; generate a real one with `openssl rand -hex 32`.",
        });
      }
      // Production has to send mail: the *chosen* service's values must be
      // set, so missing keys fail at boot rather than at first email send. A
      // key for the other service does not count — a server that cannot send
      // through the chosen one must not start.
      const mailKeys =
        MAIL_PROVIDER === "scaleway"
          ? (["SCALEWAY_TEM_SECRET_KEY", "SCALEWAY_TEM_PROJECT_ID"] as const)
          : (["RESEND_API_KEY"] as const);
      for (const key of mailKeys) {
        if (!value[key]) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [key],
            message: `${key} is required in production (MAIL_PROVIDER=${MAIL_PROVIDER}).`,
          });
        }
      }
    }
  });

export type EnvShape = z.infer<typeof envSchema>;

export type Env = Readonly<{
  nodeEnv: EnvShape["NODE_ENV"];
  databaseUrl: string;
  databaseAuthToken: string | undefined;
  betterAuthSecret: string;
  betterAuthUrl: string;
  emailFrom: string;
  mailProvider: EnvShape["MAIL_PROVIDER"];
  resendApiKey: string | undefined;
  scalewayTemSecretKey: string | undefined;
  scalewayTemProjectId: string | undefined;
  adminEmail: string | undefined;
  adminPassword: string | undefined;
  vapidPublicKey: string | undefined;
  vapidPrivateKey: string | undefined;
  vapidSubject: string | undefined;
}>;

export function parseEnv(source: NodeJS.ProcessEnv): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((issue) => {
      const path = issue.path.join(".") || "(root)";
      return `  - ${path}: ${issue.message}`;
    });
    throw new Error(
      `Invalid environment configuration:\n${lines.join("\n")}\n` +
        `See apps/admin/.env.example for the expected shape.`,
    );
  }

  return Object.freeze({
    nodeEnv: parsed.data.NODE_ENV,
    databaseUrl: parsed.data.DATABASE_URL,
    databaseAuthToken: parsed.data.DATABASE_AUTH_TOKEN || undefined,
    betterAuthSecret: parsed.data.BETTER_AUTH_SECRET,
    betterAuthUrl: parsed.data.BETTER_AUTH_URL,
    emailFrom: parsed.data.EMAIL_FROM,
    mailProvider: parsed.data.MAIL_PROVIDER,
    resendApiKey: parsed.data.RESEND_API_KEY || undefined,
    scalewayTemSecretKey: parsed.data.SCALEWAY_TEM_SECRET_KEY,
    scalewayTemProjectId: parsed.data.SCALEWAY_TEM_PROJECT_ID,
    adminEmail: parsed.data.ADMIN_EMAIL || undefined,
    adminPassword: parsed.data.ADMIN_PASSWORD || undefined,
    vapidPublicKey: parsed.data.NEXT_PUBLIC_VAPID_PUBLIC_KEY || undefined,
    vapidPrivateKey: parsed.data.VAPID_PRIVATE_KEY || undefined,
    vapidSubject: parsed.data.VAPID_SUBJECT || undefined,
  });
}

// Lazy: parsing fires on first property access, not at module load. Importing
// `envSchema` from a unit test (e.g. `env.test.ts`) won't trigger validation
// against the test process's env, which is intentionally bare.
let cached: Env | undefined;
export const env: Env = new Proxy({} as Env, {
  get(_target, prop) {
    if (!cached) cached = parseEnv(process.env);
    return cached[prop as keyof Env];
  },
});
