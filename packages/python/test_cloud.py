"""Integration test against a local Ragnarök node: RAGNAROK_CLOUD=http://127.0.0.1:<port> python test_cloud.py <account-already-credited?>"""
import json, os, sys
from ragnarok_cloud import Cloud, verify_receipt, quote, CloudError

ok = lambda n, c, x="": print(("ok  " if c else "FAIL") + " " + n + (" — " + str(x)[:200] if x != "" else ""))
f = Cloud()
if len(sys.argv) > 1 and sys.argv[1] == "id":
    print(f.account); sys.exit(0)
ok("quote", quote(60) == "0.024000", quote(60))
n = f.node(); ok("node info", n["rate"] == "0.000400", n["node"]["id"])
b = f.balance(); ok("balance", float(b["balance"]) > 0, b["balance"])
with f.open("shell", budget="0.02") as s:
    r = s.run("echo hello-cloud; echo oops 1>&2; exit 3")
    ok("run: stdout", r.stdout.strip() == "hello-cloud", r.stdout)
    ok("run: stderr", "oops" in r.stderr, r.stderr)
    ok("run: exit code", r.code == 3, r.code)
    r2 = s.run("python3 -c 'print(6*7)' 2>/dev/null || node -e 'console.log(6*7)'")
    ok("second command in same session", r2.stdout.strip() == "42", r2.stdout)
rc = s.receipt
ok("receipt verifies", verify_receipt(rc)[0], verify_receipt(rc))
ok("receipt saved", os.path.exists(os.path.join(f.dir, "receipts", rc["session"] + ".json")))
t = dict(rc); t["paid"] = "0.000000 USDG"
ok("tampered receipt fails", not verify_receipt(t)[0], verify_receipt(t)[1])
res, rc2 = f.run("sleep 30", budget="0.0008")
ok("budget stops a long command", res.closed or rc2["status"] != "completed", (res.closed, rc2["status"], rc2["seconds"]))
try:
    f.open("shell", budget="999"); ok("over-budget refused", False)
except CloudError as e:
    ok("over-budget refused", e.status in (400, 402, 403), e)
ok("fund url", "account=" + f.account in f.fund_url(), f.fund_url())
