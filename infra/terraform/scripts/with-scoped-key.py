#!/usr/bin/env python3
"""Run a read-only OpenTofu command with a scoped bunny.net key.

    with-scoped-key.py tofu plan -lock=false ...

The bunnynet provider reads databases with a login token that it gets for the
API key (POST /apikey/exchange), and bunny refuses that exchange to scoped
keys. The database API itself does accept them. So this starts a relay on
127.0.0.1, points the provider at it (BUNNYNET_API_URL) and runs the command:

- the exchange is answered here, with the key itself as the "token";
- a request that comes with that token goes to bunny with the key instead;
- a read-only key gets storage zones without their password. The last known
  one is filled in from the state (`tofu state pull`), or every plan would
  show outputs that hold it as changed. A password changed at bunny is
  therefore not noticed here;
- the provider reads the DNSSEC details of a signed zone with the call that
  switches DNSSEC on (POST /dnszone/<id>/dnssec), which a read-only key may not
  do. They are answered from the state too. DNSSEC switched off at bunny is
  noticed (the zone itself says so), a new signing key is not;
- everything else is passed on as it is. Only GET: this is for plans.

In a workflow, opentofu/setup-opentofu needs `tofu_wrapper: false`: its wrapper
copies the output of `tofu state pull`, passwords included, into the step's
outputs, which a run with debug logging prints.

Not needed any more once the provider reads databases and DNSSEC with a
read-only key (last looked at: 0.21.1, internal/api/client.go, getJWTToken, and
dnszone.go, postDnssec).
Keys: ractive/ractive.ch, kb/runbooks/bunny-keys-runbook.md.
"""

import http.client
import json
import os
import re
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

API_HOST = "api.bunny.net"


def read_state():
    state = subprocess.run(["tofu", "state", "pull"], check=True, stdout=subprocess.PIPE).stdout
    return json.loads(state) if state.strip() else {}


def attributes_by_id(state, resource_type):
    return {
        instance["attributes"]["id"]: instance["attributes"]
        for resource in state.get("resources", [])
        if resource["type"] == resource_type and resource["mode"] == "managed"
        for instance in resource["instances"]
    }


def dnssec_answer(zone):
    """What bunny answers to POST /dnszone/<id>/dnssec, from the zone in the state."""
    if not zone or not zone.get("dnssec_digest") or zone.get("dnssec_digest_type") != 2:
        return None
    return {
        "Enabled": True,
        "Digest": zone["dnssec_digest"],
        "DigestType": "SHA256 (2)",
        "Algorithm": zone["dnssec_algorithm"],
        "PublicKey": zone["dnssec_public_key"],
        "KeyTag": zone["dnssec_keytag"],
        "Flags": zone["dnssec_flags"],
    }


class Relay(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    storage_zones = {}
    dns_zones = {}

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        if self.path == "/apikey/exchange":
            self.answer(200, {"Token": json.loads(body)["AccessKey"]})
            return
        dnssec = re.fullmatch(r"/dnszone/(\d+)/dnssec", self.path)
        if dnssec:
            answer = dnssec_answer(self.dns_zones.get(int(dnssec[1])))
            if answer:
                self.answer(200, answer)
            else:
                self.refuse(409, "DNSSEC is on at bunny, but the state has no details of it: plan with the account key")
            return
        self.refuse(405, "only GET requests are passed on to bunny")

    def do_DELETE(self):
        self.refuse(405, "only GET requests are passed on to bunny")

    do_PUT = do_PATCH = do_DELETE

    def do_GET(self):
        headers = {"Accept": "application/json", "User-Agent": self.headers.get("User-Agent", "with-scoped-key")}
        headers["AccessKey"] = self.headers.get("AccessKey") or self.headers.get("Authorization", "").removeprefix("Bearer ")
        try:
            connection = http.client.HTTPSConnection(API_HOST, timeout=30)
            connection.request("GET", self.path, headers=headers)
            response = connection.getresponse()
            status, body = response.status, response.read()
            connection.close()
        except OSError as error:
            self.refuse(502, f"{API_HOST} did not answer: {error}")
            return
        zone = re.fullmatch(r"/storagezone/(\d+)", self.path)
        if zone and status == 200:
            data = json.loads(body)
            if not data.get("Password"):
                data["Password"] = self.storage_zones.get(int(zone[1]), {}).get("password") or ""
                body = data
        self.answer(status, body)

    def refuse(self, status, message):
        self.answer(status, {"Message": f"with-scoped-key.py: {message}"})

    def answer(self, status, body):
        if isinstance(body, dict):
            body = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


def main():
    if len(sys.argv) < 2:
        sys.exit("usage: with-scoped-key.py tofu plan ...")
    state = read_state()
    Relay.storage_zones = attributes_by_id(state, "bunnynet_storage_zone")
    Relay.dns_zones = attributes_by_id(state, "bunnynet_dns_zone")
    server = ThreadingHTTPServer(("127.0.0.1", 0), Relay)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    env = dict(os.environ, BUNNYNET_API_URL=f"http://127.0.0.1:{server.server_port}")
    sys.exit(subprocess.run(sys.argv[1:], env=env).returncode)


if __name__ == "__main__":
    main()
