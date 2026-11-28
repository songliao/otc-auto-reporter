#!/usr/bin/env python3
"""采集 6002 OTC Risk Management 数据，按周归档为 JSON。"""
import argparse
import json
import os
import sys
from datetime import date, datetime

import requests

from report_period import iso_week, normalize_date, report_period

BASE = "http://8.159.158.153:6002"
ENV_FILE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".env")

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


def load_env():
    if not os.path.exists(ENV_FILE):
        return
    with open(ENV_FILE, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip()
            if key.startswith("export "):
                key = key[7:].strip()
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
                value = value[1:-1]
            os.environ.setdefault(key, value)


def load_auth():
    load_env()
    username = os.getenv("OTC_6002_USERNAME")
    password = os.getenv("OTC_6002_PASSWORD")
    if not username or not password:
        raise RuntimeError("请配置 OTC_6002_USERNAME 和 OTC_6002_PASSWORD 环境变量或项目根目录 .env")
    return username, password


def fetch_week(week: str, outdir: str, start_date: str = "", end_date: str = ""):
    start = normalize_date(start_date or "2025-01-01")
    cutoff = normalize_date(end_date or date.today().isoformat(), end=True)
    if start > cutoff:
        raise ValueError("起始日期不能晚于截止日期")
    period = report_period(week, cutoff)
    auth = load_auth()
    os.makedirs(outdir, exist_ok=True)
    manifest = {"week": week, "source": BASE, "period": period,
                "start": start.isoformat(), "end": period["cutoff"],
                "generated_at": datetime.now().isoformat(), "reports": [], "errors": []}
    extra = {"start_date": start.isoformat(), "end_date": period["cutoff"]}
    for code, name in INDEXES.items():
        for key, (label, param_tpl) in REPORTS.items():
            if key == "basis_implied":
                param = f"futures_type={FUTURES_TYPE[code]}"
            else:
                param = param_tpl.format(index=code)
            url = f"{BASE}/api/report/{key}/data?{param}"
            try:
                r = requests.get(url, auth=auth, params=extra, timeout=30)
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
                manifest["errors"].append({"key": key, "index_code": code, "error": str(e)})
                print(f"  FAIL {name}/{label}: {e}")
    if not manifest["reports"] and not manifest["errors"]:
        manifest["errors"].append({"error": "上游未返回任何报表数据"})
    with open(os.path.join(outdir, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
    print(f"\n完成：{len(manifest['reports'])} 个报告 -> {outdir}")
    return not manifest["errors"]


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--week", default="", help="ISO 周次，如 2026-W48；默认按截止日计算")
    ap.add_argument("--outdir", default="")
    ap.add_argument("--start", default="2025-01-01", help="历史数据起始日 YYYY-MM-DD 或 YYYY-MM")
    ap.add_argument("--end", default=date.today().isoformat(), help="报告截止日 YYYY-MM-DD 或 YYYY-MM")
    args = ap.parse_args()
    cutoff = normalize_date(args.end, end=True)
    week = args.week or iso_week(cutoff)
    out = args.outdir or os.path.join(os.path.dirname(__file__), "..", "data", "6002", week)
    ok = fetch_week(week, os.path.abspath(out), args.start, cutoff.isoformat())
    if not ok:
        sys.exit(1)
