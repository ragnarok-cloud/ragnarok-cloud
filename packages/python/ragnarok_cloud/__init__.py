"""ragnarok-cloud: per-second compute for agents, from Python.

    from ragnarok_cloud import Cloud

    cloud = Cloud()                      # node from RAGNAROK_CLOUD, key from ~/.ragnarok/node.key (same as the CLI)
    s = cloud.open("python", budget="0.25")
    print(s.run("python -c 'print(6*7)'").stdout)
    receipt = s.stop()                   # signed by the node, verified here, saved to ~/.ragnarok/receipts/
    print(receipt["seconds"], receipt["paid"], receipt["refund"])

Your account is an ed25519 key on this machine; every request is signed with it. No sign-up, no API key.
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import secrets
import stat
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from decimal import Decimal
from pathlib import Path
from typing import Any, Optional

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

__version__ = "0.3.0"
__all__ = ["Cloud", "Session", "Result", "CloudError", "verify_receipt", "quote", "canonical", "DEFAULT_CLOUD", "DEFAULT_RATE"]

DEFAULT_CLOUD = "https://api.ragnarokcloud.com"
DEFAULT_RATE = "0.0004"  # USDG per second


class CloudError(Exception):
    def __init__(self, message: str, status: Optional[int] = None):
        super().__init__(message)
        self.status = status


def home() -> Path:
    return Path(os.environ.get("RAGNAROK_HOME") or Path.home() / ".ragnarok")


def canonical(v: Any) -> str:
    """Keys sorted at every level, no whitespace: the exact bytes the node signs (same as the JS CLI)."""
    return json.dumps(v, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def node_id(pub_b64: str) -> str:
    return "0x" + hashlib.sha256(base64.b64decode(pub_b64)).hexdigest()[:40]


def quote(seconds: int, rate: str = DEFAULT_RATE) -> str:
    """What `seconds` cost, in USDG, billed per started second."""
    return f"{Decimal(max(1, int(seconds))) * Decimal(rate):.6f}"


def verify_receipt(r: dict) -> tuple[bool, str]:
    """(ok, reason). Checks the node's signature and that the key matches the node id."""
    if not isinstance(r, dict) or not r.get("sig") or not (r.get("node") or {}).get("pub"):
        return False, "not a receipt"
    if node_id(r["node"]["pub"]) != r["node"].get("id"):
        return False, "node id does not match its public key"
    body = {k: v for k, v in r.items() if k not in ("sig", "file")}
    try:
        pub = serialization.load_der_public_key(base64.b64decode(r["node"]["pub"]))
        if not isinstance(pub, Ed25519PublicKey):
            return False, "node key is not ed25519"
        pub.verify(base64.b64decode(r["sig"]), canonical(body).encode())
        return True, "ok"
    except InvalidSignature:
        return False, "signature does not match the receipt"
    except Exception as e:  # malformed key or signature
        return False, f"bad key or signature: {e}"


def _load_key(d: Path) -> tuple[Ed25519PrivateKey, str]:
    f = d / "node.key"
    if not f.exists():
        d.mkdir(parents=True, exist_ok=True)
        k = Ed25519PrivateKey.generate()
        f.write_bytes(k.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
        try:
            os.chmod(f, stat.S_IRUSR | stat.S_IWUSR)
        except OSError:
            pass
    k = serialization.load_pem_private_key(f.read_bytes(), password=None)
    if not isinstance(k, Ed25519PrivateKey):
        raise CloudError(f"{f} is not an ed25519 key")
    pub = base64.b64encode(k.public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)).decode()
    return k, pub


@dataclass
class Result:
    code: Optional[int]
    signal: Optional[str]
    stdout: str
    stderr: str
    closed: bool = False  # True when the sandbox was stopped because the budget ran out

    @property
    def ok(self) -> bool:
        return self.code == 0


class Cloud:
    """A client for one Ragnarök node. `cloud` defaults to RAGNAROK_CLOUD, then the public node."""

    def __init__(self, cloud: Optional[str] = None, home_dir: Optional[str] = None, timeout: float = 600):
        url = (cloud or os.environ.get("RAGNAROK_CLOUD") or DEFAULT_CLOUD).rstrip("/")
        host = url.split("://", 1)[-1].split("/", 1)[0].split(":")[0]
        if not (url.startswith("https://") or (url.startswith("http://") and host in ("localhost", "127.0.0.1", "[::1]"))):
            raise CloudError("cloud nodes must use https (plain http is allowed for localhost only)")
        self.url = url
        self.dir = Path(home_dir) if home_dir else home()
        self._key, self.pub = _load_key(self.dir)
        self.account = node_id(self.pub)
        self.timeout = timeout

    # ---- signed HTTP ----
    def _headers(self, method: str, path: str, raw: bytes) -> dict:
        ts, nonce = str(int(time.time() * 1000)), secrets.token_hex(12)
        msg = "\n".join([method.upper(), path, ts, nonce, hashlib.sha256(raw).hexdigest()])
        sig = base64.b64encode(self._key.sign(msg.encode())).decode()
        return {"x-ragnarok-key": self.pub, "x-ragnarok-ts": ts, "x-ragnarok-nonce": nonce, "x-ragnarok-sig": sig}

    def _open(self, method: str, path: str, body: Optional[dict] = None):
        raw = json.dumps(body, separators=(",", ":")).encode() if body is not None else b""
        h = self._headers(method, path, raw)
        if raw:
            h["content-type"] = "application/json"
        req = urllib.request.Request(self.url + path, data=raw or None, method=method, headers=h)
        try:
            return urllib.request.urlopen(req, timeout=self.timeout)
        except urllib.error.HTTPError as e:
            try:
                msg = json.loads(e.read().decode()).get("error") or f"HTTP {e.code}"
            except Exception:
                msg = f"HTTP {e.code}"
            raise CloudError(msg, e.code) from None
        except urllib.error.URLError as e:
            raise CloudError(f"cannot reach {self.url}: {e.reason}") from None

    def _json(self, method: str, path: str, body: Optional[dict] = None) -> dict:
        with self._open(method, path, body) as r:
            return json.loads(r.read().decode())

    # ---- API ----
    def node(self) -> dict:
        """Public node info: id, rate, workers, deposit details."""
        with urllib.request.urlopen(self.url + "/v1/node", timeout=30) as r:
            return json.loads(r.read().decode())

    def balance(self) -> dict:
        """Balance, held funds, deposits and recent sessions of this account."""
        return self._json("GET", "/v1/account")

    def fund_url(self) -> str:
        n = self.node()
        page = (n.get("deposit") or {}).get("fundUrl") or self.url.replace("//api.", "//") + "/fund"
        return f"{page}?account={self.account}"

    def open(self, worker: str = "shell", budget: Optional[str] = None, seconds: Optional[int] = None) -> "Session":
        """Open a sandbox (shell, python or node). The budget is held from your balance; unused budget returns on stop()."""
        body: dict = {"worker": worker}
        if budget is not None:
            body["budget"] = str(budget)
        if seconds is not None:
            body["seconds"] = int(seconds)
        return Session(self, self._json("POST", "/v1/sessions", body))

    def run(self, cmd: str, worker: str = "shell", budget: str = "0.05") -> tuple[Result, dict]:
        """Open, run one command, stop. Returns (result, receipt)."""
        s = self.open(worker, budget=budget)
        try:
            res = s.run(cmd)
        finally:
            rc = s.stop()
        return res, rc

    def receipts(self) -> list[dict]:
        d = self.dir / "receipts"
        out = []
        for f in d.glob("*.json") if d.exists() else []:
            try:
                out.append(json.loads(f.read_text()))
            except Exception:
                pass
        return sorted(out, key=lambda r: r.get("closed", ""), reverse=True)


class Session:
    def __init__(self, cloud: Cloud, s: dict):
        self.cloud, self.info = cloud, s
        self.id: str = s["session"]
        self.node: str = s.get("node", "")
        self.worker: str = s.get("worker", "")
        self.max_seconds: int = s.get("maxSeconds", 0)
        self.receipt: Optional[dict] = None

    def run(self, cmd: str) -> Result:
        """Run a shell command in the sandbox and wait for it. Output is collected as it streams."""
        out = {"stdout": [], "stderr": []}
        exit_: dict = {}
        with self.cloud._open("POST", f"/v1/sessions/{self.id}/exec", {"cmd": cmd}) as r:
            for line in r:
                line = line.strip()
                if not line:
                    continue
                m = json.loads(line)
                if m.get("t") == "exit":
                    exit_ = m
                elif m.get("t") in out:
                    out[m["t"]].append(base64.b64decode(m.get("d", "")))
        return Result(exit_.get("code"), exit_.get("signal"), b"".join(out["stdout"]).decode(errors="replace"),
                      b"".join(out["stderr"]).decode(errors="replace"), bool(exit_.get("closed")))

    def stop(self) -> dict:
        """Close the sandbox, settle, and return the node-signed receipt (verified and saved locally)."""
        if self.receipt:
            return self.receipt
        r = self.cloud._json("POST", f"/v1/sessions/{self.id}/stop")["receipt"]
        ok, why = verify_receipt(r)
        if not ok:
            raise CloudError("the node returned a receipt that does not verify: " + why)
        if r["node"]["id"] != self.node:
            raise CloudError("the receipt was signed by a different node than the one that opened the session")
        d = self.cloud.dir / "receipts"
        d.mkdir(parents=True, exist_ok=True)
        (d / f"{r['session']}.json").write_text(json.dumps(r, indent=2) + "\n")
        self.receipt = r
        return r

    def __enter__(self) -> "Session":
        return self

    def __exit__(self, *exc) -> None:
        self.stop()
