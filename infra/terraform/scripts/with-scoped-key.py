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
- everything else is passed on as it is. Only GET: this is for plans.

Not needed any more once the provider reads databases with a scoped key (last
looked at: 0.21.1, internal/api/client.go, getJWTToken).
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


def zone_passwords():
    state = subprocess.run(["tofu", "state", "pull"], check=True, stdout=subprocess.PIPE).stdout
    return {
        instance["attributes"]["id"]: instance["attributes"].get("password")
        for resource in (json.loads(state) if state.strip() else {}).get("resources", [])
        if resource["type"] == "bunnynet_storage_zone" and resource["mode"] == "managed"
        for instance in resource["instances"]
    }


class Relay(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    passwords = {}

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        if self.path != "/apikey/exchange":
            self.answer(405, b"with-scoped-key.py passes on GET requests only")
            return
        self.answer(200, json.dumps({"Token": json.loads(body)["AccessKey"]}).encode())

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
            self.answer(502, f"with-scoped-key.py: {API_HOST} did not answer: {error}".encode())
            return
        zone = re.fullmatch(r"/storagezone/(\d+)", self.path)
        if zone and status == 200:
            data = json.loads(body)
            if not data.get("Password"):
                data["Password"] = self.passwords.get(int(zone[1])) or ""
                body = json.dumps(data).encode()
        self.answer(status, body)

    def answer(self, status, body):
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
    Relay.passwords = zone_passwords()
    server = ThreadingHTTPServer(("127.0.0.1", 0), Relay)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    env = dict(os.environ, BUNNYNET_API_URL=f"http://127.0.0.1:{server.server_port}")
    sys.exit(subprocess.run(sys.argv[1:], env=env).returncode)


if __name__ == "__main__":
    main()
