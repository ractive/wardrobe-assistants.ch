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
| Resend | `send.*` subdomain | Outbound transactional mail when the admin app runs without `MAIL_PROVIDER=scaleway` — it sends via `send.wardrobe-assistants.ch` as the MAIL FROM envelope |
| Scaleway Transactional Email | Apex SPF include + its own DKIM selector | Outbound transactional mail when the admin app runs with `MAIL_PROVIDER=scaleway`; its MAIL FROM envelope is the apex itself |

Apex MX belongs entirely to ImprovMX. Resend uses `send.wardrobe-assistants.ch` (not the apex) for its envelope, so it needs nothing at the apex. Scaleway's envelope is the apex, so its include sits in the one apex SPF record beside ImprovMX's. Resend's records stay in place while the app sends through Scaleway: they are the way back.

## DNS records

### ImprovMX (tofu-managed, `infra/terraform/dns.tf`)

| Type | Name | Value | Priority |
|------|------|-------|----------|
| MX | `wardrobe-assistants.ch` | `mx1.improvmx.com` | 10 |
| MX | `wardrobe-assistants.ch` | `mx2.improvmx.com` | 20 |
| TXT | `wardrobe-assistants.ch` | `v=spf1 include:spf.improvmx.com include:_spf.tem.scaleway.com ~all` | — |

**Note:** Only one apex SPF TXT record is allowed (RFC 7208). The apex SPF (`apex_spf_txt`) therefore carries both apex senders, ImprovMX and Scaleway (two DNS lookups of the ten SPF allows). Any further apex sender goes into that same record; never add a second `v=spf1` TXT at the apex.

### Resend (dashboard-managed, `lifecycle.ignore_changes = all`)

| Type | Name | Purpose |
|------|------|---------|
| TXT | `resend._domainkey` | Resend DKIM — managed via Resend dashboard |
| TXT | `send` | `v=spf1 include:amazonses.com ~all` — Resend SPF for `send.*` |
| MX | `send` | Resend bounce handling via Amazon SES |

### Scaleway Transactional Email (tofu-managed, `infra/terraform/dns.tf`)

TEM domain `wardrobe-assistants.ch`, id `eaa54b95-9aae-477a-9c88-a96de2832ed8`, project `d788b63e-c945-4695-be13-4b7e7e93eed4`, region `fr-par`. The values are the ones `scw tem domain get eaa54b95-9aae-477a-9c88-a96de2832ed8` showed on 2026-12-13.

| Type | Name | Purpose |
|------|------|---------|
| TXT | `wardrobe-assistants.ch` | `include:_spf.tem.scaleway.com` in the apex SPF above (`apex_spf_txt`) |
| TXT | `d788b63e-c945-4695-be13-4b7e7e93eed4._domainkey` | Scaleway DKIM key (`scaleway_dkim`); the selector is the project id |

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
dig TXT d788b63e-c945-4695-be13-4b7e7e93eed4._domainkey.wardrobe-assistants.ch +short
# Should return the v=DKIM1 key from dns.tf, split into two quoted strings
# (one TXT string holds at most 255 characters); joined without the `" "`
# between them, it must equal the dns.tf value

# DMARC
dig TXT _dmarc.wardrobe-assistants.ch +short
# Should include rua=mailto:dmarc-reports@...
```

Then:
1. Log in to the ImprovMX dashboard — both MX and SPF should show a green checkmark.
2. Send a test mail to `info@wardrobe-assistants.ch` and confirm it arrives at the configured destination mailbox.
3. `scw tem domain check eaa54b95-9aae-477a-9c88-a96de2832ed8`, then `scw tem domain get eaa54b95-9aae-477a-9c88-a96de2832ed8`: `status` must be `checked` (Scaleway may take a few minutes to re-check).

## Production EMAIL_FROM

The `EMAIL_FROM` environment variable for the admin app is injected via bunny Magic Container and must be:

```text
Wardrobe Assistants <info@wardrobe-assistants.ch>
```

Rotate via `hoppy template env --update` (do not edit the container app env directly — use `hoppy` to keep the pipeline in sync). See `kb/admin-architecture/decision-log.md` for the iter-13 pattern.
