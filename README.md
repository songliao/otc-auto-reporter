# OTC Auto Reporter

场外衍生品周报自动化工具：采集 6001 场外工作台与 6002 风险管理数据，在 16:9 Web 页面中编辑观点、调整情景并导出 PDF。

## 主要功能

- 按 ISO 周次采集数据，支持自然日起止日期；首页始终显示当前周。
- 月报按重叠月份计入，日报按精确自然日过滤。
- 17 页周报模板，图表、标题、图表说明和关键洞察均可编辑并自动保存。
- 投资端场外期权 Quote 口径累计绝对盈亏曲线，默认从 2024-11-01 开始展示。
- 多情景分析：共用真实曲线终点和三个未来日期，每个情景独立设置名称及四期累计盈亏。
- 希腊值页支持导入交易日报 PDF。
- 一键导出 1280×720、16:9 的 PDF。

## 环境要求

- Python 3.10+，推荐 Python 3.12
- 可访问 6001、6002 数据源的网络环境
- 现代浏览器；图表和 PDF 导出依赖 jsDelivr CDN

## 快速开始

### 1. 安装依赖

```bash
python3 -m venv .venv
./.venv/bin/python -m pip install flask requests pymupdf
```

### 2. 配置数据源登录信息

在项目根目录创建 `.env`：

```dotenv
OTC_6001_USERNAME=你的用户名
OTC_6001_PASSWORD=你的密码
OTC_6002_USERNAME=你的用户名
OTC_6002_PASSWORD=你的密码
```

也可以使用系统环境变量，系统环境变量优先于 `.env`：

```bash
export OTC_6001_USERNAME='你的用户名'
export OTC_6001_PASSWORD='你的密码'
export OTC_6002_USERNAME='你的用户名'
export OTC_6002_PASSWORD='你的密码'
```

刷新 6001 登录会话：

```bash
./.venv/bin/python collectors/login_6001.py
```

脚本会更新 `collectors/session_6001.json`。未配置环境变量时会交互输入，密码不会回显。6002 使用 Basic Auth，采集时直接从上述环境变量读取凭据。

### 3. 采集数据

```bash
# 采集当前 ISO 周，截止到当天
./.venv/bin/python collect.py

# 指定周次、历史起始日和报告截止日
./.venv/bin/python collect.py --week YYYY-Www --start YYYY-MM-DD --end YYYY-MM-DD
```

参数说明：

| 参数 | 说明 |
| --- | --- |
| `--week` | ISO 周次，如 `YYYY-Www`；省略时按截止日所在周计算 |
| `--start` | 历史图表起始日，支持 `YYYY-MM` 或 `YYYY-MM-DD`，默认 `2025-01` |
| `--end` | 报告截止日，支持 `YYYY-MM` 或 `YYYY-MM-DD`，默认当天 |

任一数据源采集失败时，脚本会以非零状态退出。本周尚未采集数据时仍可进入预览页。

### 4. 启动 Web 服务

```bash
./start.sh
```

打开 `http://127.0.0.1:7788/`。

可选配置：

```bash
# 修改端口
PORT=8080 ./start.sh

# 允许局域网访问
HOST=0.0.0.0 ./start.sh

# 开发模式，模板自动重载
./start.sh --debug
```

## 使用说明

### 首页

- 默认选择当前 ISO 周。
- 可按日历日筛选报告周期，也可切换为全部周次。
- 分别展示报告周期、数据实际截止日和采集状态。

### 预览页

- 标题、报告周期、发布日期、图表说明和关键洞察可直接点击编辑。
- 每页图表可独立设置自然日区间，图表与导出结果共用该区间。
- 内容自动保存到 `config/views/<周次>.json`，也可点击「保存观点」立即保存。

### 投资端收益风险情景

- 真实曲线使用 6001 投资端场外期权 Quote 口径累计绝对盈亏。
- 日期列包含真实曲线终点和三个共用未来节点。
- 每个情景包含四期可编辑累计盈亏，第一期作为该情景曲线锚点。
- 点击「加入图表」后绘制虚线情景曲线，可增加、删除或清除情景。
- 最后一个日期在横轴高亮，终端盈亏在图表右侧标识；相近终端值会自动错位。
- 编辑控件仅用于预览，导出 PDF 时自动隐藏。

### 导入交易日报

在希腊值页点击「导入交易日报」，选择 PDF 后自动解析并更新本页数据。导入结果保存在本地 `data/6001/<周次>/greeks_daily.json`。

### 导出 PDF

点击右上角「导出 16:9 PDF」，文件下载到浏览器默认下载目录，文件名为：

```text
场外衍生品风险管理周报_<周次>.pdf
```

导出前会自动隐藏日期筛选、情景编辑表单和空白占位内容。

## 目录结构

```text
.
├── server.py                       Flask Web 服务
├── start.sh                        启动脚本
├── collect.py                      一键采集两个数据源
├── collectors/
│   ├── fetch_6001.py               6001 数据采集
│   ├── fetch_6002.py               6002 数据采集
│   ├── login_6001.py               6001 登录与会话刷新
│   ├── report_period.py            ISO 周与自然日处理
│   └── session_6001.json           本地登录会话，不提交
├── config/
│   ├── template.json               17 页模板与图表数据映射
│   └── views/<周次>.json           本地报告内容，不提交
├── data/<数据源>/<周次>/           本地采集数据，不提交
├── output/                         本地导出文件，不提交
├── templates/                      Jinja 页面模板
└── static/                         前端脚本与样式
```

## 模板与样式

- `config/template.json` 定义页序、标题和 `chart_source` 数据映射。
- `templates/` 定义首页、封面、章节页、数据页和情景编辑表单。
- `static/preview.css` 控制 1280×720 版式、深色主题和打印样式。
- `static/preview.js` 负责数据过滤、ECharts 图表、情景联动、自动保存和 PDF 导出。

## 数据与安全

以下内容仅保存在本地，已被 `.gitignore` 忽略，**不要提交或推送**：

- `config/views/`：周报标题、观点、日期区间和情景数据
- `data/`：采集到的业务数据
- `output/`：导出的报告文件
- `.env`：账号密码
- `collectors/session_*.json`：登录会话

提交代码前请检查暂存区，确保只包含代码、模板、样式和必要的配置说明。
