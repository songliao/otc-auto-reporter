#!/usr/bin/env python3
"""采集 6001 OTC 工作台的业务报表，按周归档为 JSON。

会话 cookie 从 session_6001.json 读取；过期时需在浏览器重新登录并更新该文件。
"""
import argparse
import json
import os
import sys
from datetime import date, datetime

import requests

from report_period import iso_week, normalize_date, report_period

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
INVEST_PNL_START = "2024-11-01"


def to_full_date(value: str, end: bool = False) -> str:
    return normalize_date(value, end=end).isoformat()


def params_for(key: str, start: str, end: str) -> dict:
    if key in MONTHLY_KEYS:
        return {"start": start[:7], "end": end[:7]}
    return {"start_date": to_full_date(start), "end_date": to_full_date(end, end=True)}


def fetch_week(start_date: str, end_date: str, week: str, outdir: str):
    start = normalize_date(start_date)
    cutoff = normalize_date(end_date, end=True)
    if start > cutoff:
        raise ValueError("起始日期不能晚于截止日期")
    period = report_period(week, cutoff)
    os.makedirs(outdir, exist_ok=True)
    cookies = load_cookies()
    s = requests.Session()
    s.cookies.update(cookies)
    manifest = {
        "week": week, "source": BASE, "period": period,
        "start": start.isoformat(), "end": period["cutoff"],
        "generated_at": datetime.now().isoformat(), "reports": [], "errors": [],
    }
    for key, label in REPORTS.items():
        params = params_for(key, start.isoformat(), period["cutoff"])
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
            manifest["errors"].append({"key": key, "error": str(e)})
            print(f"  FAIL {label}: {e}")
    if manifest["errors"]:
        with open(os.path.join(outdir, "manifest.json"), "w", encoding="utf-8") as f:
            json.dump(manifest, f, ensure_ascii=False, indent=2)
        print(f"\n6001 采集失败：{len(manifest['errors'])} 个报表未获取。请更新 collectors/session_6001.json。")
        return False
    try:
        key = "invest_otc_pnl_quote"
        label = "投资端场外期权 Quote 口径绝对盈亏"
        url = f"{BASE}/api/report/pnl_analysis/data"
        r = s.get(url, params={
            "start_date": INVEST_PNL_START,
            "end_date": period["cutoff"],
            "trade_book": "INVEST",
        }, timeout=30)
        r.raise_for_status()
        data = r.json()
        if "detail" in data:
            raise ValueError(data["detail"])
        title = "投资端场外期权绝对盈亏（Quote 口径）"
        data.update(title=title, subtitle=(
            f"日期范围：{INVEST_PNL_START} ~ {period['cutoff']}；"
            "交易簿：投资端；参数组：Quote 口径；金额类型：累计绝对盈亏"
        ))
        rel = f"{key}.json"
        with open(os.path.join(outdir, rel), "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        manifest["reports"].append({
            "key": key, "label": label, "file": rel,
            "title": title, "section_title": data.get("section_title"),
            "rows": len(data.get("data", [])), "derived_from": "pnl_analysis?trade_book=INVEST",
        })
        print(f"  OK   {label} -> {rel} ({len(data.get('data', []))} rows)")
    except Exception as e:
        manifest["errors"].append({"key": "invest_otc_pnl_quote", "error": str(e)})
        print(f"  FAIL 投资端场外期权 Quote 口径绝对盈亏: {e}")

    # 名义本金按口径拆分，生成三份独立数据供各页使用。
    # API 的 trade_type 只支持 OTC(收益凭证)，没有纯场外期权单值：
    #   客需/对冲端场外期权 = HEDGE − HEDGE/OTC
    #   收益凭证            = HEDGE/OTC
    #   投资端场外期权      = INVEST（投资端无收益凭证，INVEST/OTC 恒为 0）
    try:
        url = f"{BASE}/api/report/monthly_notional/data"
        base_p = params_for("monthly_notional", start.isoformat(), period["cutoff"])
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
        manifest["errors"].append({"key": "notional_variants", "error": str(e)})
        print(f"  FAIL 名义本金口径派生: {e}")

    with open(os.path.join(outdir, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
    print(f"\n完成：{len(manifest['reports'])} 个报告 -> {outdir}")
    return not manifest["errors"]


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--start", default="2025-01-01", help="历史数据起始日 YYYY-MM-DD 或 YYYY-MM")
    ap.add_argument("--end", default=date.today().isoformat(), help="报告截止日 YYYY-MM-DD 或 YYYY-MM")
    ap.add_argument("--week", default="", help="ISO 周次，如 2026-W48；默认按截止日计算")
    ap.add_argument("--outdir", default="")
    args = ap.parse_args()
    cutoff = normalize_date(args.end, end=True)
    week = args.week or iso_week(cutoff)
    out = args.outdir or os.path.join(os.path.dirname(__file__), "..", "data", "6001", week)
    ok = fetch_week(args.start, cutoff.isoformat(), week, os.path.abspath(out))
    if not ok:
        sys.exit(1)
