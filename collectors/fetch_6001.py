#!/usr/bin/env python3
"""采集 6001 OTC 工作台的业务报表，按周归档为 JSON。

会话 cookie 从 session_6001.json 读取；过期时需在浏览器重新登录并更新该文件。
"""
import argparse
import calendar
import json
import os
from datetime import datetime

import requests

BASE = "http://8.159.158.153:6001/reports"
SESSION_FILE = os.path.join(os.path.dirname(__file__), "session_6001.json")

# key -> 中文名
REPORTS = {
    "monthly_notional": "月度名义本金趋势",
    "monthly_product_count": "月度产品数量统计",
    "monthly_margin": "月度保证金统计",
    "pnl_analysis": "绝对盈亏分析",
    "hedge_factor": "因子分解",
    "daily_capital_yield": "投资累计占资收益率",
    "yield_rate_analysis": "名义本金收益率分析",
}


def load_cookies():
    with open(SESSION_FILE, encoding="utf-8") as f:
        return json.load(f)


# 月度报表用 start/end（YYYY-MM）；日度报表用 start_date/end_date（YYYY-MM-DD）
MONTHLY_KEYS = {"monthly_notional", "monthly_product_count", "monthly_margin"}


def to_full_date(month: str, end: bool = False) -> str:
    """YYYY-MM -> YYYY-MM-DD；end=True 取该月最后一天。"""
    parts = month.split("-")
    if len(parts) == 3:
        return month
    y, m = int(parts[0]), int(parts[1])
    day = calendar.monthrange(y, m)[1] if end else 1
    return f"{y:04d}-{m:02d}-{day:02d}"


def params_for(key: str, start: str, end: str) -> dict:
    if key in MONTHLY_KEYS:
        return {"start": start[:7], "end": end[:7]}
    return {"start_date": to_full_date(start), "end_date": to_full_date(end, end=True)}


def fetch_week(start_month: str, end_month: str, week: str, outdir: str):
    os.makedirs(outdir, exist_ok=True)
    cookies = load_cookies()
    s = requests.Session()
    s.cookies.update(cookies)
    manifest = {
        "week": week, "source": BASE,
        "start": start_month, "end": end_month,
        "generated_at": datetime.now().isoformat(), "reports": [],
    }
    for key, label in REPORTS.items():
        params = params_for(key, start_month, end_month)
        url = f"{BASE}/api/report/{key}/data"
        try:
            r = s.get(url, params=params, timeout=30)
            r.raise_for_status()
            data = r.json()
            if "detail" in data:
                print(f"  SKIP {label}: {data['detail'][:60]}")
                continue
            rel = f"{key}.json"
            with open(os.path.join(outdir, rel), "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False, indent=2)
            manifest["reports"].append({
                "key": key, "label": label, "file": rel,
                "title": data.get("title"), "section_title": data.get("section_title"),
                "rows": len(data.get("data", [])),
            })
            print(f"  OK   {label} -> {rel} ({len(data.get('data', []))} rows)")
        except Exception as e:
            print(f"  FAIL {label}: {e}")
    # 名义本金按口径拆分，生成三份独立数据供各页使用。
    # API 的 trade_type 只支持 OTC(收益凭证)，没有纯场外期权单值：
    #   客需/对冲端场外期权 = HEDGE − HEDGE/OTC
    #   收益凭证            = HEDGE/OTC
    #   投资端场外期权      = INVEST（投资端无收益凭证，INVEST/OTC 恒为 0）
    try:
        url = f"{BASE}/api/report/monthly_notional/data"
        base_p = params_for("monthly_notional", start_month, end_month)
        def raw(**extra):
            return s.get(url, params={**base_p, **extra}, timeout=30).json()
        raw_hedge = raw(trade_book="HEDGE")
        raw_sn = raw(trade_book="HEDGE", trade_type="OTC")
        raw_inv = raw(trade_book="INVEST")
        hedge = {r["year_month"]: r for r in raw_hedge.get("data", [])}
        sn = {r["year_month"]: r for r in raw_sn.get("data", [])}
        invest = {r["year_month"]: r for r in raw_inv.get("data", [])}
        fields = ("new_notional", "settled_notional", "outstanding_notional")
        def sub(a, b): return {k: a.get(k, 0) - b.get(k, 0) for k in fields}
        def pick(a):   return {k: a.get(k, 0) for k in fields}
        variants = [
            ("monthly_notional__hedge_otc", "月度名义本金趋势 — 对冲端场外期权",
             "统计口径：对冲端场外期权（= 对冲端全部 − 收益凭证）；金额类型：名义本金",
             [{"year_month": m, **sub(hedge.get(m, {}), sn.get(m, {}))} for m in hedge],
             "对冲端场外期权名义本金（派生口径）", "HEDGE - HEDGE/OTC", raw_hedge),
            ("monthly_notional__structured_note", "月度名义本金趋势 — 收益凭证",
             "统计口径：对冲端；交易类型：收益凭证；金额类型：名义本金",
             [{"year_month": m, **pick(sn.get(m, {}))} for m in hedge],
             "收益凭证名义本金（派生口径）", "HEDGE/OTC", raw_sn),
            ("monthly_notional__invest_otc", "月度名义本金趋势 — 投资端场外期权",
             "统计口径：投资端；交易类型：场外期权；金额类型：名义本金",
             [{"year_month": m, **pick(invest.get(m, {}))} for m in hedge],
             "投资端场外期权名义本金（派生口径）", "INVEST", raw_inv),
        ]
        for key, title, subtitle, rows, label, source, raw_data in variants:
            derived = dict(raw_data)
            derived.update(title=title, subtitle=subtitle, data=rows)
            rel = f"{key}.json"
            with open(os.path.join(outdir, rel), "w", encoding="utf-8") as f:
                json.dump(derived, f, ensure_ascii=False, indent=2)
            manifest["reports"].append({
                "key": key, "label": label, "file": rel,
                "title": title, "section_title": derived.get("section_title"),
                "rows": len(rows), "derived_from": source,
            })
            print(f"  OK   {label} -> {rel} ({len(rows)} rows)")
    except Exception as e:
        print(f"  FAIL 名义本金口径派生: {e}")

    with open(os.path.join(outdir, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
    print(f"\n完成：{len(manifest['reports'])} 个报告 -> {outdir}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--start", default="2026-06")
    ap.add_argument("--end", default="2026-11")
    ap.add_argument("--week", default=datetime.now().strftime("%Y-W%W"))
    ap.add_argument("--outdir", default="")
    args = ap.parse_args()
    out = args.outdir or os.path.join(os.path.dirname(__file__), "..", "data", "6001", args.week)
    fetch_week(args.start, args.end, args.week, os.path.abspath(out))
