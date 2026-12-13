// DNS zone + records for wardrobe-assistants.ch.
//
// Email stack — three separate email systems coexist by design:
//   - ImprovMX (apex): handles inbound mail to info@wardrobe-assistants.ch.
//     Apex MX records (improvmx_mx_1 / improvmx_mx_2) and the apex SPF TXT
//     (apex_spf_txt) are tofu-managed in this file.
//   - Resend (Forge): outbound transactional mail when the admin app runs
//     without MAIL_PROVIDER=scaleway. Its Return-Path (MAIL FROM) is
//     mail.wardrobe-assistants.ch, which CNAMEs to Resend's Forge host
//     (mail_cname), so its SPF and bounce MX come from there, not the apex.
//     The DKIM key and the legacy send.* records are dashboard-managed
//     (lifecycle.ignore_changes = all) and stay, as Resend asks.
//   - Scaleway Transactional Email (from 2026-12-13): outbound transactional
//     mail when the admin app runs with MAIL_PROVIDER=scaleway. Its envelope
//     sender is the apex itself, so its SPF include sits in the one apex SPF
//     record (apex_spf_txt), beside ImprovMX's; its DKIM key is scaleway_tem_dkim.
//     Resend's records stay: they are the way back.
//
// Three Resend records, 17098158 (resend._domainkey DKIM), 17098160 (send
// TXT) and 17098159 (send MX), are imported for visibility;
// lifecycle.ignore_changes = all keeps OpenTofu from modifying them. The
// Resend dashboard is the source of truth for those three; rotating the DKIM
// key happens there. Resend's Forge `mail` CNAME (mail_cname) and the DMARC
// record (dmarc_txt, 17098161) are tofu-managed like every other record here:
// change them in this file, not in the bunny dashboard.

resource "bunnynet_dns_zone" "wardrobe_assistants_ch" {
  domain = "wardrobe-assistants.ch"
  // DNSSEC is on live. Turning it off while the DS record is published at
  // the registry makes validating resolvers reject the whole domain.
  dnssec_enabled = true

  lifecycle {
    prevent_destroy = true
  }
}

resource "bunnynet_dns_record" "apex_cname" {
  zone  = bunnynet_dns_zone.wardrobe_assistants_ch.id
  type  = "CNAME"
  name  = ""
  value = "wardrobe-assistants-ch.b-cdn.net"
  ttl   = 0

  lifecycle {
    prevent_destroy = true
  }
}

resource "bunnynet_dns_record" "www_cname" {
  zone  = bunnynet_dns_zone.wardrobe_assistants_ch.id
  type  = "CNAME"
  name  = "www"
  value = "wardrobe-assistants-ch.b-cdn.net"
  ttl   = 0

  lifecycle {
    prevent_destroy = true
  }
}

resource "bunnynet_dns_record" "admin_cname" {
  zone  = bunnynet_dns_zone.wardrobe_assistants_ch.id
  type  = "CNAME"
  name  = "admin"
  value = "mc-r6f39iacv2.b-cdn.net"
  ttl   = 0

  lifecycle {
    prevent_destroy = true
  }
}

// Resend Forge activation: mail.wardrobe-assistants.ch is the Forge
// Return-Path subdomain and must CNAME to Resend's Forge host. The value comes
// from the Resend dashboard (Domains > wardrobe-assistants.ch > Configuration >
// Activate Resend Forge) — don't change it here without changing it there.
// Nothing else may live at `mail` (CNAME exclusivity). The legacy send.* and
// DKIM records below stay: Resend's Forge docs say not to remove them.
// https://resend.com/docs/forge
resource "bunnynet_dns_record" "mail_cname" {
  zone  = bunnynet_dns_zone.wardrobe_assistants_ch.id
  type  = "CNAME"
  name  = "mail"
  value = "send.forge.rmta.net"
  ttl   = 0

  lifecycle {
    prevent_destroy = true
  }
}

// iter-20: DMARC now has an rua= reporting address (forwarded via ImprovMX).
// Scaleway Transactional Email asks for p=none as well, which this says.
// ignore_changes removed so tofu can drive the value. Next progression:
// tighten to p=quarantine; pct=25 once reports are clean, then p=reject.
resource "bunnynet_dns_record" "dmarc_txt" {
  zone  = bunnynet_dns_zone.wardrobe_assistants_ch.id
  type  = "TXT"
  name  = "_dmarc"
  value = "v=DMARC1; p=none; rua=mailto:dmarc-reports@wardrobe-assistants.ch;"
  ttl   = 0

  lifecycle {
    prevent_destroy = true
  }
}

resource "bunnynet_dns_record" "resend_dkim_txt" {
  zone  = bunnynet_dns_zone.wardrobe_assistants_ch.id
  type  = "TXT"
  name  = "resend._domainkey"
  value = "managed-by-resend-see-dashboard"
  ttl   = 0

  lifecycle {
    ignore_changes  = all
    prevent_destroy = true
  }
}

resource "bunnynet_dns_record" "send_spf_txt" {
  zone  = bunnynet_dns_zone.wardrobe_assistants_ch.id
  type  = "TXT"
  name  = "send"
  value = "v=spf1 include:amazonses.com ~all"
  ttl   = 0

  lifecycle {
    ignore_changes  = all
    prevent_destroy = true
  }
}

resource "bunnynet_dns_record" "send_mx" {
  zone     = bunnynet_dns_zone.wardrobe_assistants_ch.id
  type     = "MX"
  name     = "send"
  value    = "feedback-smtp.eu-west-1.amazonses.com"
  priority = 10
  ttl      = 0

  lifecycle {
    ignore_changes  = all
    prevent_destroy = true
  }
}

# iter-20: ImprovMX apex MX records for inbound info@wardrobe-assistants.ch.
# These are tofu-managed (no lifecycle.ignore_changes) — the source of truth
# is this file. Resend's Return-Path is mail.wardrobe-assistants.ch (Forge,
# mail_cname) and Scaleway needs no MX, so apex MX belongs entirely to
# ImprovMX.
#
# Note on CNAME-at-apex coexistence: bunny.net DNS performs CNAME flattening
# at the apex (resolver returns the flattened A/AAAA), so MX/TXT records can
# coexist with the apex CNAME. Verified by `dig MX wardrobe-assistants.ch`
# returning the ImprovMX hosts after apply.
resource "bunnynet_dns_record" "improvmx_mx_1" {
  zone     = bunnynet_dns_zone.wardrobe_assistants_ch.id
  type     = "MX"
  name     = ""
  value    = "mx1.improvmx.com"
  priority = 10
  ttl      = 0
  lifecycle {
    prevent_destroy = true
  }
}

resource "bunnynet_dns_record" "improvmx_mx_2" {
  zone     = bunnynet_dns_zone.wardrobe_assistants_ch.id
  type     = "MX"
  name     = ""
  value    = "mx2.improvmx.com"
  priority = 20
  ttl      = 0
  lifecycle {
    prevent_destroy = true
  }
}

# Apex SPF: ImprovMX (forwarded mail) and Scaleway Transactional Email, whose
# envelope sender is the apex. Only one apex SPF record is allowed per
# RFC 7208, so every apex sender goes into this one record; never add a second
# `v=spf1` TXT at the apex. Two DNS lookups of the ten SPF allows. The value is
# the one Scaleway showed for the domain on 2026-12-13 (`scw tem domain get`).
# Resend's MAIL FROM is mail.wardrobe-assistants.ch (Forge, via mail_cname),
# whose SPF comes through the CNAME, so it needs nothing here.
resource "bunnynet_dns_record" "apex_spf_txt" {
  zone  = bunnynet_dns_zone.wardrobe_assistants_ch.id
  type  = "TXT"
  name  = ""
  value = "v=spf1 include:spf.improvmx.com include:_spf.tem.scaleway.com ~all"
  ttl   = 0
  lifecycle {
    prevent_destroy = true
  }
}

# The first Scaleway DKIM key, from the shared project d788b63e-… (TEM domain
# eaa54b95-9aae-477a-9c88-a96de2832ed8, revoked on 2026-12-13 when the domain
# moved to its own project; see scaleway_tem_dkim below). Dead since then;
# removed once the new domain is checked and production sends through it.
# Scaleway also suggests an apex MX to blackhole.tem.scaleway.com: not added,
# the apex MX belongs to ImprovMX.
resource "bunnynet_dns_record" "scaleway_dkim" {
  zone  = bunnynet_dns_zone.wardrobe_assistants_ch.id
  type  = "TXT"
  name  = "d788b63e-c945-4695-be13-4b7e7e93eed4._domainkey"
  value = "v=DKIM1; h=sha256; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAt2OMoMFL2fl2PSzNznlXu2h3O7gMy+bBeBk/FCNfc+OHZj0jtSB0gq/Qy1xPOCtrShgJKyFD2hqnvmhxzKrw0SUB6wmTnoQ1lI2p+y4Z0KCeIPMBmBbJQQH+f0q2JbiNbPquNxSVsuwwp/VANnbGyy+0GdFyipkG9bMOdJAq+qVbOOy4NiluZBuxajCoKklfDNbW8gdezc9/kM8uydQlIaf+XdM0lqPns2fSkiMkezAxSyjzdbMF3mR2y4xHp5NqMJrgxScA10wuHc2Uez808DIFf4jazLiJwh+QvuX9cwYMjzBVBSMuRKf9A2ywCnfilm2rc5UNLjInqvYbFTgJIQIDAQAB"
  ttl   = 0

  lifecycle {
    prevent_destroy = true
  }
}

# Scaleway Transactional Email DKIM key for wardrobe-assistants.ch in its own
# Scaleway project (ADR-027, 2026-12-13): TEM domain
# 7b85901c-4be7-422b-9a20-ca0a4eb98b04, project and selector
# b0a636d7-5c75-4354-9ce2-e64720213543, region fr-par. The value is the one
# `scw tem domain get` showed on 2026-12-13; it is public DNS data. A new key
# from Scaleway means changing it here.
resource "bunnynet_dns_record" "scaleway_tem_dkim" {
  zone  = bunnynet_dns_zone.wardrobe_assistants_ch.id
  type  = "TXT"
  name  = "b0a636d7-5c75-4354-9ce2-e64720213543._domainkey"
  value = "v=DKIM1; h=sha256; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAxpFC9eD/Bx+uyXucxbxI2n9JJrZFuCN5fitH0fHSrkIQ/Ep0AU/k0qy30Hhg/aizjbqanOX8WPvFoZVbukPatBeFXGwAHupWu7nBq4dFyWuQ9KJ+CuuNEppKmLZpH/V59bdIsTmVPn9tkr7M2B6/ue6qJsjSCwKkMYqLXSciDSfC/VDoY1kKMprKJ09jtkpXRmealKsghIVxsKmhyrFOAlaYwEaUl+VQ+cL3u73vjc3+EyvJ3Gho5u34QyoTiB+S3qIXYxmXk2/N5qIbQZ0BYf2pzNS9klOt72UYiP8Vmmblmo13qYVJS+VFB1D55jM9N5Lhjdns1yN03HRMTQ3Y8QIDAQAB"
  ttl   = 0

  lifecycle {
    prevent_destroy = true
  }
}
