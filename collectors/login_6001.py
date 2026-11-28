#!/usr/bin/env python3
import getpass
import json
import os
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
ENV_FILE = ROOT / ".env"
BASE = "http://8.159.158.153:6001"
SESSION_FILE = Path(__file__).with_name("session_6001.json")


def load_env():
    if not ENV_FILE.exists():
        return
    for line in ENV_FILE.read_text(encoding="utf-8").splitlines():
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


def main():
    load_env()
    username = os.getenv("OTC_6001_USERNAME") or input("用户名: ").strip()
    password = os.getenv("OTC_6001_PASSWORD") or getpass.getpass("密码: ")
    with requests.Session() as session:
        session.get(f"{BASE}/login", timeout=35).raise_for_status()
        response = session.post(
            f"{BASE}/auth/login",
            json={"username": username, "password": password},
            headers={
                "X-Workbench-Request": "1",
                "Origin": BASE,
                "Referer": f"{BASE}/login",
            },
            timeout=35,
        )
        try:
            result = response.json()
        except ValueError:
            result = {}
        if not response.ok:
            raise SystemExit(f"登录失败：{result.get('error') or response.status_code}")
        cookie = session.cookies.get("otc_workbench_session")
        if not cookie:
            raise SystemExit("登录成功但未返回 otc_workbench_session Cookie")
        SESSION_FILE.write_text(
            json.dumps({"otc_workbench_session": cookie}, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
    print(f"登录成功，已更新 {SESSION_FILE}")


if __name__ == "__main__":
    main()
