#!/usr/bin/env python3
"""一键采集两个数据源到指定周次。

用法：
  python3 collect.py --week 2026-W47 --start 2026-06 --end 2026-11
"""
import argparse
import subprocess
import sys
import os
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))


def run(script, args):
    cmd = [sys.executable, os.path.join(HERE, script)] + args
    print(f"\n>>> {' '.join(cmd)}")
    r = subprocess.run(cmd)
    if r.returncode != 0:
        print(f"!! {script} 失败", file=sys.stderr)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--week", required=True)
    ap.add_argument("--start", default="2025-01")
    ap.add_argument("--end", default=datetime.now().strftime("%Y-%m"))
    args = ap.parse_args()

    run("fetch_6001.py", ["--start", args.start, "--end", args.end, "--week", args.week,
                          "--outdir", os.path.join(HERE, "data", "6001", args.week)])
    run("fetch_6002.py", ["--week", args.week,
                          "--start", args.start + "-01", "--end", args.end + "-28",
                          "--outdir", os.path.join(HERE, "data", "6002", args.week)])
    print(f"\n采集完成。启动 Web App：python3 server.py  →  http://127.0.0.1:7788/")
