# OTC Auto Reporter

场外衍生品周报自动化工具：从两个内部数据源采集数据，在 16:9 Web 预览页就地填写观点，一键导出 PDF。

## 目录结构

```
.
├── server.py                  Web 服务（Flask）
├── start.sh                   启动脚本
├── collect.py                 一键采集两个数据源
├── collectors/
│   ├── fetch_6001.py          采集 6001 场外工作台（业务报表）
│   ├── fetch_6002.py          采集 6002 OTC Risk Management（波动率/基差）
│   └── session_6001.json      6001 登录会话 cookie（过期需更新）
├── config/
│   ├── template.json          12 页周报模板与数据映射
│   └── views/<周次>.json      每周填写的观点（自动保存）
├── data/
│   ├── 6001/<周次>/           6001 采集的报表 JSON
│   └── 6002/<周次>/           6002 采集的报表 JSON
├── output/                    导出的 PDF
├── templates/                 页面模板
└── static/                    前端样式与脚本
```

## 日常使用

**1. 采集本周数据**

```bash
python3 collect.py --week 2026-W47
# 或指定区间：
python3 collect.py --week 2026-W47 --start 2025-01 --end 2026-11
```

- `--week`：周次标识，如 `2026-W47`
- `--start` / `--end`：月份区间 `YYYY-MM`（默认 `2025-01` 至当月）。脚本会自动按报表类型转换参数：月度报表用 `start/end`，日度报表用 `start_date/end_date` 并补全为完整日期，确保拉取到最新交易日。

**2. 启动 Web 服务**

```bash
./start.sh
```

浏览器打开 `http://127.0.0.1:7788/`，选择周次进入预览。

如需改端口：`PORT=8080 ./start.sh`；如需局域网访问：`HOST=0.0.0.0 ./start.sh`。

**3. 填写观点并导出**

在每页右侧「关键洞察」区直接编辑，自动保存。点右上角「导出 16:9 PDF」生成 PDF 到浏览器下载目录。

## 会话过期处理

6001 需要登录会话。若采集报 401/403，更新 `collectors/session_6001.json`：

1. 用浏览器登录 `http://8.159.158.153:6001/`（账号见内部记录）
2. 从浏览器开发者工具或 playwright 会话中取出 `otc_workbench_session` cookie 值
3. 更新 JSON 中该字段

6002 使用 Basic Auth，凭据写在 `collectors/fetch_6002.py` 的 `AUTH` 常量中。

## 版式与模板

周报内容与页序定义在 `config/template.json`，每页的 `chart_source` 字段指定图表来自哪个数据源与报表。`static/preview.css` 控制版式（当前为自定义深蓝风格，16:9 = 1280×720 逻辑像素）。
