---
title: Email DNS runbook
type: runbook
status: active
---

# Email DNS runbook

Documents the email DNS for `wardrobe-assistants.ch`: added in iter-20 for ImprovMX and Resend; Scaleway Transactional Email added on 2026-12-13.

## Architecture

Three email systems coexist on the same domain by design:

| System | Scope | Purpose |
|--------|-------|---------|
| ImprovMX | Apex (`wardrobe-assistants.ch`) | Inbound mail — forwards `info@wardrobe-assistants.ch` to the configured destination mailbox |
| Resend (Forge) | `mail.*` subdomain (CNAME to Resend's Forge host); legacy `send.*` records kept | Outbound transactional mail when the admin app runs without `MAIL_PROVIDER=scaleway` — its Return-Path (MAIL FROM) is `mail.wardrobe-assistants.ch` |
| Scaleway Transactional Email | Apex SPF include + its own DKIM selector | Outbound transactional mail when the admin app runs with `MAIL_PROVIDER=scaleway`; its MAIL FROM envelope is the apex itself |

Apex MX belongs entirely to ImprovMX. Resend (Forge) uses `mail.wardrobe-assistants.ch` (not the apex) for its envelope; that name CNAMEs to `send.forge.rmta.net`, which carries the SPF and the bounce MX, so Resend needs nothing at the apex. Scaleway's envelope is the apex, so its include sits in the one apex SPF record beside ImprovMX's. Resend's records stay in place while the app sends through Scaleway: they are the way back.

## DNS records

### ImprovMX (tofu-managed, `infra/terraform/dns.tf`)

| Type | Name | Value | Priority |
|------|------|-------|----------|
| MX | `wardrobe-assistants.ch` | `mx1.improvmx.com` | 10 |
| MX | `wardrobe-assistants.ch` | `mx2.improvmx.com` | 20 |
| TXT | `wardrobe-assistants.ch` | `v=spf1 include:spf.improvmx.com include:_spf.tem.scaleway.com ~all` | — |

**Note:** Only one apex SPF TXT record is allowed (RFC 7208). The apex SPF (`apex_spf_txt`) therefore carries both apex senders, ImprovMX and Scaleway (two DNS lookups of the ten SPF allows). Any further apex sender goes into that same record; never add a second `v=spf1` TXT at the apex.

### Resend

DKIM and the legacy `send.*` records are dashboard-managed (`lifecycle.ignore_changes = all`): the Resend dashboard is their source of truth. The `mail` CNAME is tofu-managed (`mail_cname`, no `ignore_changes`): when Resend changes the Forge target, change it in `dns.tf`, not in the bunny dashboard, or the next apply reverts it.

| Type | Name | Purpose |
|------|------|---------|
| TXT | `resend._domainkey` | Resend DKIM — managed via Resend dashboard |
| TXT | `send` | `v=spf1 include:amazonses.com ~all` — legacy Resend SPF for `send.*`, kept as Resend's Forge docs ask |
| MX | `send` | legacy Resend bounce handling via Amazon SES, kept likewise |
| CNAME | `mail` | `send.forge.rmta.net` — the live Resend Forge Return-Path (tofu-managed `mail_cname`, value from the Resend dashboard) |

### Scaleway Transactional Email (tofu-managed, `infra/terraform/dns.tf`)

TEM domain `wardrobe-assistants.ch`, id `7b85901c-4be7-422b-9a20-ca0a4eb98b04`, in its own project `b0a636d7-5c75-4354-9ce2-e64720213543` (named `wardrobe-assistants.ch`), region `fr-par`. The values are the ones `scw tem domain get 7b85901c-4be7-422b-9a20-ca0a4eb98b04` showed on 2026-12-13. (The domain was first created in the shared project `d788b63e-…` as `eaa54b95-…`; it was revoked there when it moved, and its DKIM record removed.)

| Type | Name | Purpose |
|------|------|---------|
| TXT | `wardrobe-assistants.ch` | `include:_spf.tem.scaleway.com` in the apex SPF above (`apex_spf_txt`) |
| TXT | `b0a636d7-5c75-4354-9ce2-e64720213543._domainkey` | Scaleway DKIM key (`scaleway_tem_dkim`); the selector is the project id |

Scaleway also suggests an apex MX to `blackhole.tem.scaleway.com` for domains without one. Not added: the apex MX belongs to ImprovMX, and the domain verifies without it. Scaleway's DMARC suggestion (`p=none`) is what the existing `_dmarc` record already says.

### DMARC

| Type | Name | Value |
|------|------|-------|
| TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:dmarc-reports@wardrobe-assistants.ch;` |

DMARC reports are sent to `dmarc-reports@wardrobe-assistants.ch`, which ImprovMX forwards to the configured destination mailbox. The progression plan: monitor reports for one week, then tighten to `p=quarantine; pct=25`, then `p=reject` once reports are clean.

## Verification

After `tofu apply`:

```sh
# ImprovMX MX records
dig MX wardrobe-assistants.ch +short
# Should return: 10 mx1.improvmx.com. and 20 mx2.improvmx.com.

# Apex SPF (must be exactly one TXT starting with v=spf1)
dig TXT wardrobe-assistants.ch +short
# Should return: "v=spf1 include:spf.improvmx.com include:_spf.tem.scaleway.com ~all"
# (Multiple SPF records = automatic spam — check carefully)

# Scaleway DKIM
dig TXT b0a636d7-5c75-4354-9ce2-e64720213543._domainkey.wardrobe-assistants.ch +short
# Should return the v=DKIM1 key from dns.tf, split into two quoted strings
# (one TXT string holds at most 255 characters); joined without the `" "`
# between them, it must equal the dns.tf value

# Resend Forge Return-Path (the live Resend envelope)
dig CNAME mail.wardrobe-assistants.ch +short
# Should return: send.forge.rmta.net.
dig TXT mail.wardrobe-assistants.ch +short
# Should return a "v=spf1 ip4:… ~all" record (through the CNAME)
dig MX mail.wardrobe-assistants.ch +short
# Should return: 10 feedback.forge.rmta.net.

# DMARC
dig TXT _dmarc.wardrobe-assistants.ch +short
# Should include rua=mailto:dmarc-reports@...
```

Then:
1. Log in to the ImprovMX dashboard — both MX and SPF should show a green checkmark.
2. Send a test mail to `info@wardrobe-assistants.ch` and confirm it arrives at the configured destination mailbox.
3. `scw tem domain check 7b85901c-4be7-422b-9a20-ca0a4eb98b04`, then `scw tem domain get 7b85901c-4be7-422b-9a20-ca0a4eb98b04`: `status` must be `checked` (Scaleway may take a few minutes to re-check).
4. After switching back to Resend: the `Return-Path` header of a mail Resend sent must end in `@mail.wardrobe-assistants.ch` (Forge), which `dig` alone cannot show.

## Mail provider (Scaleway Transactional Email or Resend)

The admin app picks its mail service by `MAIL_PROVIDER` (ADR-027 in [[admin-architecture/decision-log]]): `scaleway` sends through Scaleway TEM with `SCALEWAY_TEM_SECRET_KEY` and `SCALEWAY_TEM_PROJECT_ID`; unset, empty or `resend` sends through Resend with `RESEND_API_KEY`. Production refuses to boot without the chosen service's values. Production runs with `scaleway` since 2026-12-13.

What exists at Scaleway (organization `d788b63e-c945-4695-be13-4b7e7e93eed4`, region `fr-par`). One project per mail domain (ADR-027): this domain has the project `wardrobe-assistants.ch`, id `b0a636d7-5c75-4354-9ce2-e64720213543`, with the no-commitment TEM offer `essential`; no other TEM domain lives in it.

- TEM domain `wardrobe-assistants.ch`, id `7b85901c-4be7-422b-9a20-ca0a4eb98b04`, status `checked` since 2026-12-13.
- IAM application `wardrobe-assistants.ch` (`4412b1c9-a91a-488e-83c9-b40bed216c50`) with one policy, `wardrobe-assistants.ch transactional e-mail` (`015409e6-66fc-44c2-a56a-56dd03e782f2`): one rule, `TransactionalEmailEmailApiCreate` on the project `b0a636d7-…` only, nothing else. So the key can send as wardrobe-assistants.ch and no other domain: sending in another project is refused with `permissions_denied` (checked 2026-12-13). Its API key (`scw iam api-key list bearer-id=4412b1c9-a91a-488e-83c9-b40bed216c50`) expires 2027-12-13; renew it before then. The secret key is the container's `SCALEWAY_TEM_SECRET_KEY`.

Switch production (the container `wardrobe-assistants-admin`, app `h4vme6Uhod4W3Yu`, container `h4vme6Uhod4W3Yu-63yu`):

```bash
APP=h4vme6Uhod4W3Yu; C=h4vme6Uhod4W3Yu-63yu
read -rs VAL   # paste the secret key, then Enter
hoppy container template env --app-id "$APP" --container-id "$C" --add "SCALEWAY_TEM_SECRET_KEY=$VAL" >/dev/null; unset VAL
hoppy container template env --app-id "$APP" --container-id "$C" --add SCALEWAY_TEM_PROJECT_ID=b0a636d7-5c75-4354-9ce2-e64720213543
hoppy container template env --app-id "$APP" --container-id "$C" --list
# both names listed? only then:
hoppy container template env --app-id "$APP" --container-id "$C" --add MAIL_PROVIDER=scaleway
hoppy container template env --app-id "$APP" --container-id "$C" --list
```

The first `--list` comes before the switch: with a value missing, the switch would roll a container that refuses to boot, while without the switch the app keeps sending through Resend. Leave `RESEND_API_KEY` where it is: it is the way back (`--remove MAIL_PROVIDER`, or `--update MAIL_PROVIDER=resend`).

Check: the admin answers (`npm run smoke:public`), then trigger a mail (a password reset for your own account). `scw tem email list project-id=b0a636d7-5c75-4354-9ce2-e64720213543 mail-rcpt=<your address>` shows it as `sent`. A refused mail leaves `[email] Scaleway send failed { status, type, to }` in the container log, with Scaleway's error type (`permissions_denied`, `invalid_arguments`, `quotas_exceeded`, …) and a masked address.

Moving the domain to another Scaleway project (done once, 2026-12-13, from the shared project): a domain exists in one project only, so it is revoked in the old project before it is created in the new one, and the new domain gets a new DKIM key under the new project id. Switch production to Resend first (`--remove MAIL_PROVIDER`) so no mail fails in between; then `scw account project create`, `scw tem offer-subscriptions update project-id=<new> name=essential` (a new project has no TEM offer), `scw tem domain revoke`, `scw tem domain create project-id=<new>`, the new DKIM record through `dns.tf` and apply, wait for `checked`, re-scope the policy rule with `scw iam rule update`, `--update SCALEWAY_TEM_PROJECT_ID=<new>`, and switch back. Last, once the new domain is `checked` and production sends through it: delete the old DKIM record's `bunnynet_dns_record` block from `dns.tf` (deleting the block also drops its `prevent_destroy`, so the plan shows 1 to destroy), apply, check with `dig` that the old selector is gone, and update the import line and id table in [[runbooks/iac-runbook]]. Production was on Resend for about 12 minutes that day. The apex SPF stays as it is.

Rotate the key: `scw iam api-key create application-id=4412b1c9-a91a-488e-83c9-b40bed216c50 default-project-id=b0a636d7-5c75-4354-9ce2-e64720213543 expires-at=<date> description=…`, set the new secret with `--update SCALEWAY_TEM_SECRET_KEY=…` as above, check a mail goes out, then `scw iam api-key delete <old access key>`.

## Production EMAIL_FROM

The `EMAIL_FROM` environment variable for the admin app is injected via bunny Magic Container and must be:

```text
Wardrobe Assistants <info@wardrobe-assistants.ch>
```

Rotate via `hoppy template env --update` (do not edit the container app env directly — use `hoppy` to keep the pipeline in sync). See `kb/admin-architecture/decision-log.md` for the iter-13 pattern.
