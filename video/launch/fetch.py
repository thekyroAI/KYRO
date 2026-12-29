"""Save the Kyro responses that the video shows: python3 fetch.py http://localhost:4000"""
import json, sys, urllib.request as u, pathlib
B = sys.argv[1].rstrip("/")
def call(path, body=None):
    r = u.Request(B + path, data=json.dumps(body).encode() if body else None, headers={"content-type": "application/json", "user-agent": "curl/8"})
    return json.load(u.urlopen(r, timeout=30))
T = "0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9"   # AAPL stock token
W = "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73"   # the chain's WETH contract, so nobody's personal wallet
from datetime import datetime, timezone
now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
def doc(fmt, content): return call("/v1/normalize", {"format": fmt, "template": "financial_table", "content": content, "observedAt": now})
out = {
  "csv": doc("csv", 'Ticker,Fiscal Period,Revenue\nEXMPL,Q4 2025,"$1,250,000.00"\n'),
  "xml": doc("xml", "<filings><filing><Ticker>EXMPL</Ticker><NetIncome>$310,000.00</NetIncome></filing><filing><Ticker>SMPLE</Ticker><NetIncome>$84,500.00</NetIncome></filing></filings>"),
  "api": doc("json", '[{"Ticker":"EXMPL","Closing Price":"$1,234.50"}]'),
  "quote": call("/v1/quote?symbol=AAPL"),
  "dex": call(f"/v1/dex/liquidity?token={T}"),
  "wallet": call(f"/v1/wallet/state?address={W}"),
}
h = out["quote"]["attestation"]["payloadHash"]
out["receipt"] = next(r for r in call("/v1/receipts?limit=20")["receipts"] if r["payloadHash"] == h)
out["verify"] = call("/v1/verify", {"envelope": out["quote"]})
pathlib.Path(__file__).with_name("data.js").write_text("const DATA = " + json.dumps(out, indent=1) + ";\n")
for k in ("csv", "xml", "api"): print(k, out[k]["data"]["records"], out[k]["validation"])
print(out["quote"]["data"]["price"], out["quote"]["validation"], out["receipt"], out["verify"])
