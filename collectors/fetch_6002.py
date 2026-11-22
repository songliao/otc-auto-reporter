#!/usr/bin/env python3
"""采集 6002 OTC Risk Management 数据，按周归档为 JSON。"""
import argparse
import json
import os
from datetime import datetime

import requests

BASE = "http://8.159.158.153:6002"
AUTH = ("REDACTED", "REDACTED")

# 报告 key -> (中文名, 参数模板)
REPORTS = {
    "volatility_hv": ("历史波动率 HV", "index_code={index}"),
    "volatility_skew": ("波动率偏度 Skew", "index_code={index}"),
    "basis_implied": ("隐含基差率", "index_code={index}"),
    "basis_correlation": ("期现相关性", "index_code={index}"),
}

INDEXES = {
    "000852": "中证1000",
    "000300": "沪深300",
    "000905": "中证500",
    "000016": "上证50",
}
# basis_implied 接口只认 futures_type，不认 index_code（传 index_code 四个指数返回同一份数据）
FUTURES_TYPE = {"000852": "IM", "000905": "IC", "000300": "IF", "000016": "IH"}


def fetch_week(week: str, outdir: str, start_date: str = "", end_date: str = ""):
    os.makedirs(outdir, exist_ok=True)
    manifest = {"week": week, "source": BASE, "generated_at": datetime.now().isoformat(), "reports": []}
    extra = {}
    if start_date: extra["start_date"] = start_date
    if end_date: extra["end_date"] = end_date
    for code, name in INDEXES.items():
        for key, (label, param_tpl) in REPORTS.items():
            if key == "basis_implied":
                param = f"futures_type={FUTURES_TYPE[code]}"
            else:
                param = param_tpl.format(index=code)
            url = f"{BASE}/api/report/{key}/data?{param}"
            try:
                r = requests.get(url, auth=AUTH, params=extra, timeout=30)
                r.raise_for_status()
                data = r.json()
                if "detail" in data:
                    print(f"  SKIP {name}/{label}: {data['detail'][:60]}")
                    continue
                rel = f"{key}__{code}.json"
                with open(os.path.join(outdir, rel), "w", encoding="utf-8") as f:
                    json.dump(data, f, ensure_ascii=False, indent=2)
                manifest["reports"].append({
                    "key": key, "index_code": code, "index_name": name,
                    "label": label, "file": rel,
                    "title": data.get("title"), "section_title": data.get("section_title"),
                })
                print(f"  OK   {name}/{label} -> {rel} ({len(data.get('data', []))} rows)")
            except Exception as e:
                print(f"  FAIL {name}/{label}: {e}")
    with open(os.path.join(outdir, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
    print(f"\n完成：{len(manifest['reports'])} 个报告 -> {outdir}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--week", default=datetime.now().strftime("%Y-W%W"))
    ap.add_argument("--outdir", default="")
    ap.add_argument("--start", default="2025-01-01", help="起始日期 YYYY-MM-DD")
    ap.add_argument("--end", default="", help="结束日期 YYYY-MM-DD")
    args = ap.parse_args()
    out = args.outdir or os.path.join(os.path.dirname(__file__), "..", "data", "6002", args.week)
    fetch_week(args.week, os.path.abspath(out), args.start, args.end)
