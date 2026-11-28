#!/usr/bin/env python3
"""周报自动化 Web App 后端。

职责：
- 列出已采集的周（data/6001 与 data/6002 下）
- 提供某周两个数据源的 JSON
- 保存用户在预览页填写的观点（config/views/<week>.json）
- 渲染 16:9 周报预览页
"""
import json
import os
import re
from datetime import date, datetime

import pymupdf
from flask import Flask, abort, jsonify, render_template, request, send_from_directory

from collectors.report_period import iso_week, parse_date, report_period, week_bounds

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(ROOT, "data")
CONFIG = os.path.join(ROOT, "config")
VIEWS = os.path.join(CONFIG, "views")

GREEKS_GROUPS = [
    {"label": "对冲参数", "span": 2},
    {"label": "场外希腊值", "span": 5},
]
GREEKS_COLUMNS = [
    {"key": "code", "label": "标的", "align": "left"},
    {"key": "b", "label": "b", "format": "pct1"},
    {"key": "vol", "label": "vol", "format": "pct1"},
    {"key": "otc_delta", "label": "Delta(手)", "format": "num1"},
    {"key": "gamma", "label": "1% Gamma(手)", "format": "num1"},
    {"key": "vega", "label": "1% Vega Cash", "format": "int"},
    {"key": "rho", "label": "1% Rho Q Cash", "format": "int"},
    {"key": "theta", "label": "1-Day Theta", "format": "int"},
]

_CODE_RE = re.compile(r"^\d{6}\.(?:SH|SZ|BJ)$")
_NUM_RE = re.compile(r"^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?%?$")

app = Flask(__name__, template_folder="templates", static_folder="static")


def _parse_num(tok):
    t = tok.strip().replace(",", "").replace("−", "-")
    return float(t[:-1]) / 100.0 if t.endswith("%") else float(t)


def _read_code_blocks(lines, start, end, n):
    """从文本行中读取「代码 + n 个数值」的连续块，保留出现顺序。"""
    out = {}
    i = start
    while i < end:
        if _CODE_RE.match(lines[i]):
            vals = []
            j = i + 1
            while j < end and len(vals) < n and not _CODE_RE.match(lines[j]):
                if not _NUM_RE.match(lines[j]):
                    break
                vals.append(_parse_num(lines[j]))
                j += 1
            if len(vals) == n:
                out[lines[i]] = vals
            i = j
        else:
            i += 1
    return out


def parse_daily_report(raw):
    """解析交易日报 PDF 第一页，返回 (rows, as_of_date)。"""
    doc = pymupdf.open(stream=raw, filetype="pdf")
    try:
        lines = [l.strip() for l in doc[0].get_text("text").splitlines() if l.strip()]
    finally:
        doc.close()

    as_of = ""
    for line in lines[:12]:
        m = re.search(r"20\d{2}-\d{2}-\d{2}", line)
        if m:
            as_of = m.group(0)
            break
    if not as_of:
        as_of = datetime.now().strftime("%Y-%m-%d")

    delta_header = next((i for i, l in enumerate(lines) if "DeltaCash" in l), None)
    if delta_header is None:
        raise ValueError("未找到日终 Delta 表头")
    delta_start = delta_header + 1
    delta_end = next((i for i in range(delta_start, len(lines)) if "计" in lines[i] and "DeltaCash" in lines[i]), len(lines))
    delta = _read_code_blocks(lines, delta_start, delta_end, 5)

    greek_start = next((i for i, l in enumerate(lines) if "Gamma" in l), None)
    if greek_start is None:
        raise ValueError("未找到日终希腊值表头")
    greek = _read_code_blocks(lines, greek_start + 1, len(lines), 5)

    rows = []
    for code, dv in delta.items():
        gv = greek.get(code)
        if not gv:
            continue
        rows.append({
            "code": code,
            "b": dv[0],
            "vol": dv[1],
            "otc_delta": dv[2],
            "gamma": gv[0],
            "vega": int(gv[2]),
            "rho": int(gv[3]),
            "theta": int(gv[4]),
        })
    if not rows:
        raise ValueError("未能从 PDF 中识别出标的行")
    return rows, as_of


def list_weeks():
    weeks = set()
    for site in ("6001", "6002"):
        d = os.path.join(DATA, site)
        if os.path.isdir(d):
            for name in os.listdir(d):
                path = os.path.join(d, name)
                if os.path.isdir(path):
                    try:
                        week_bounds(name)
                    except ValueError:
                        continue
                    weeks.add(name)
    current = iso_week(date.today())
    weeks.add(current)
    return sorted(weeks, key=lambda w: week_bounds(w)[0], reverse=True)


def load_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def site_week_data(site, week):
    d = os.path.join(DATA, site, week)
    if not os.path.isdir(d):
        return None
    out = {}
    for fn in os.listdir(d):
        if fn.endswith(".json"):
            out[fn[:-5]] = load_json(os.path.join(d, fn))
    return out


def latest_data_date(site_data):
    latest = None
    for report in (site_data or {}).values():
        if not isinstance(report, dict):
            continue
        values = [report.get("as_of", "")]
        rows = report.get("data") or report.get("rows") or []
        values.extend(r.get(k, "") for r in rows for k in ("trade_date", "date"))
        for value in values:
            try:
                current = parse_date(value)
            except (TypeError, ValueError):
                continue
            if latest is None or current > latest:
                latest = current
    return latest.isoformat() if latest else ""


def period_details(week):
    try:
        week_bounds(week)
    except ValueError:
        abort(404)
    today = date.today()
    cutoff = today if week == iso_week(today) else week_bounds(week)[1]
    sites = {site: site_week_data(site, week) or {} for site in ("6001", "6002")}
    for site_data in sites.values():
        manifest = site_data.get("manifest", {})
        try:
            requested = parse_date(manifest.get("end", ""))
        except (TypeError, ValueError):
            continue
        if requested <= week_bounds(week)[1]:
            cutoff = requested
            break
    period = report_period(week, cutoff)
    data_dates = [latest_data_date(site_data) for site_data in sites.values()]
    period["data_as_of"] = max((d for d in data_dates if d), default="")
    period["is_current"] = week == iso_week(today)
    period["has_data"] = any(
        key != "manifest" and isinstance(report, dict) and bool(report.get("data") or report.get("rows"))
        for site_data in sites.values() for key, report in site_data.items()
    )
    return period


@app.route("/")
def index():
    periods = [period_details(w) for w in list_weeks()]
    return render_template("index.html", periods=periods, default_week=iso_week(date.today()))


@app.route("/api/weeks")
def api_weeks():
    return jsonify(list_weeks())


@app.route("/api/data/<week>")
def api_data(week):
    return jsonify({
        "week": week,
        "6001": site_week_data("6001", week) or {},
        "6002": site_week_data("6002", week) or {},
    })


@app.route("/preview/<week>")
def preview(week):
    period = period_details(week)
    template = load_json(os.path.join(CONFIG, "template.json"))
    view_path = os.path.join(VIEWS, f"{week}.json")
    view = load_json(view_path) if os.path.exists(view_path) else {}
    boot = {
        "week": week,
        "period": period,
        "data": {
            "6001": site_week_data("6001", week) or {},
            "6002": site_week_data("6002", week) or {},
        },
        "view": view,
        "slides": template["slides"],
    }
    return render_template("preview.html", week=week, template=template, view=view, boot=boot, period=period)


@app.route("/api/view/<week>", methods=["GET", "POST"])
def api_view(week):
    os.makedirs(VIEWS, exist_ok=True)
    path = os.path.join(VIEWS, f"{week}.json")
    if request.method == "GET":
        return jsonify(load_json(path) if os.path.exists(path) else {})
    data = request.get_json(force=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    return jsonify({"ok": True, "saved_at": datetime.now().isoformat()})


@app.route("/api/import/daily/<week>", methods=["POST"])
def api_import_daily(week):
    if not re.fullmatch(r"[A-Za-z0-9_-]+", week):
        return jsonify({"ok": False, "error": "周次格式不合法"}), 400
    upload = request.files.get("file")
    if not upload:
        return jsonify({"ok": False, "error": "请选择交易日报 PDF"}), 400
    raw = upload.read()
    if not raw.startswith(b"%PDF"):
        return jsonify({"ok": False, "error": "文件不是 PDF"}), 400
    try:
        rows, as_of = parse_daily_report(raw)
    except Exception as exc:
        return jsonify({"ok": False, "error": f"解析失败：{exc}"}), 400

    payload = {
        "title": "日终希腊值（对冲参数）",
        "subtitle": f"数据来源：交易日报 {as_of}；基于当前对冲参数计算",
        "as_of": as_of,
        "groups": GREEKS_GROUPS,
        "columns": GREEKS_COLUMNS,
        "rows": rows,
    }
    out_dir = os.path.join(DATA, "6001", week)
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, "greeks_daily.json"), "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    return jsonify({"ok": True, "date": as_of, "rows": len(rows), "data": payload})


if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser(description="OTC Auto Reporter web service")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=7788)
    ap.add_argument("--debug", action="store_true")
    args = ap.parse_args()
    print(f"OTC Auto Reporter -> http://{args.host}:{args.port}/")
    app.run(host=args.host, port=args.port, debug=args.debug, use_reloader=False)
