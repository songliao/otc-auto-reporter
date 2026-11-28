#!/usr/bin/env python3
"""一键采集两个数据源到指定 ISO 报告周。

用法：
  python3 collect.py --week 2026-W48 --start 2025-01 --end 2026-11-27
"""
import argparse
import subprocess
import sys
import os
from datetime import date

from collectors.report_period import iso_week, normalize_date, report_period

HERE = os.path.dirname(os.path.abspath(__file__))


def run(script, args):
    cmd = [sys.executable, os.path.join(HERE, "collectors", script)] + args
    print(f"\n>>> {' '.join(cmd)}")
    r = subprocess.run(cmd)
    if r.returncode != 0:
        print(f"!! {script} 失败", file=sys.stderr)
    return r.returncode == 0


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--week", default="", help="ISO 周次，如 2026-W48；默认按截止日计算")
    ap.add_argument("--start", default="2025-01", help="历史数据起始日 YYYY-MM-DD 或 YYYY-MM")
    ap.add_argument("--end", default=date.today().isoformat(), help="报告截止日 YYYY-MM-DD 或 YYYY-MM")
    args = ap.parse_args()
    try:
        start = normalize_date(args.start)
        cutoff = normalize_date(args.end, end=True)
        if start > cutoff:
            raise ValueError("起始日期不能晚于截止日期")
        week = args.week or iso_week(cutoff)
        period = report_period(week, cutoff)
    except ValueError as exc:
        ap.error(str(exc))

    ok = run("fetch_6001.py", ["--start", start.isoformat(), "--end", period["cutoff"], "--week", week,
                              "--outdir", os.path.join(HERE, "data", "6001", week)])
    ok = run("fetch_6002.py", ["--week", week,
                              "--start", start.isoformat(), "--end", period["cutoff"],
                              "--outdir", os.path.join(HERE, "data", "6002", week)]) and ok
    if not ok:
        sys.exit(1)
    print(f"\n采集完成：{week}，报告周期 {period['start']} 至 {period['cutoff']}。")
    print(f"启动 Web App：python3 server.py  →  http://127.0.0.1:7788/")
