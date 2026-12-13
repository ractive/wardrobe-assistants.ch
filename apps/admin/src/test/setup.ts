import { expect } from "vitest";
import * as axeMatchers from "vitest-axe/matchers";

expect.extend(axeMatchers);

// No test may send real mail: blank every mail key a developer's shell or
// `.env.local` could carry, so lib/email falls back to its no-key path. Tests
// that exercise the providers mock `./env` and `fetch` instead (email.test.ts).
for (const key of [
  "MAIL_PROVIDER",
  "RESEND_API_KEY",
  "SCALEWAY_TEM_SECRET_KEY",
  "SCALEWAY_TEM_PROJECT_ID",
]) {
  process.env[key] = "";
}
