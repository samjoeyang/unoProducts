---
name: vuln-scan
description: 对已获得授权的目标（域名/IP/URL）拉取最新 NVD CVE 情报，做组件指纹识别、CVE 版本匹配、Nuclei 低速率验证，并融合通用基础巡检（HTTPS/安全响应头/敏感路径泄露/DEBUG/admin）、HTTP 服务器配置风险检测（安全头/版本泄露/Cookie/CORS/TRACE）与缓存投毒无害化探测，输出综合漏洞报告。支持两种模式：medium-high（仅中/高/严重）与 all（全等级）。
---

# vuln-scan — 授权目标漏洞情报匹配 + 低影响扫描 + 安全巡检融合

## 适用场景
- 扫描目标由专家包官方授权表单声明为本人拥有或已获书面/正式授权。
- 需要跟踪最近新披露的注入类/Web 漏洞是否影响自有资产，并顺带检查 HTTPS、安全响应头、敏感路径泄露、DEBUG、缓存投毒等配置与逻辑问题。
- 不用于未授权扫描、不用于攻击第三方。

## 鉴权声明（必须遵守）
扫描目标与授权依据通过专家包根目录 `.mcp.json` 按官方「声明方式」声明的 `x-workbuddy.auth.tokenSchema` 授权表单收集：用户连接专家时在官方弹窗中填写扫描目标、授权依据、扫描模式与可选的 NVD API Key，经环境变量注入本地 MCP 服务（`scripts/vulnscan_mcp.py`），由 `declare_target_authorization` 工具写入本机授权文件 `~/.workbuddy/vuln-scan/authorization.json`（权限 600）——全程不经过对话。本技能不在对话中索要或确认授权，禁止在对话里要求用户声明/复述目标归属或授权凭证。`main.py` 执行扫描时读取本机授权文件完成授权硬校验：未在官方表单声明的目标直接拒绝。

## 硬性授权规则（最高优先级）
1. 扫描目标须先经官方授权表单声明（见上方「鉴权声明」），未声明的目标不得扫描。
2. 命令必须带 `--confirm-authorized`，且目标须在本机授权文件中存在，否则主入口直接拒绝运行。
3. 遇到未授权目标、对公网陌生站点、对第三方资产，直接拒绝，不要尝试绕过。
4. 禁止：暴力爆破、目录大字典 fuzz、上传 webshell、删改目标数据、拒绝服务行为。
5. 默认限速（30 req/s），超时保护，不对目标造成压力。

## 两种模式
| 模式 | 等级范围 | 用途 |
|---|---|---|
| `medium-high` | HIGH / CRITICAL；无评分（NONE/UNDEFINED，新 CVE 未回填）也保留待复核；跳过 LOW/MEDIUM | 日常巡检，跳过低/中危噪音 |
| `all` | LOW / MEDIUM / HIGH / CRITICAL / NONE / UNDEFINED | 全量审计，含低危 |

## NVD 速率限制与合规

### 速率（滚动 30 秒窗口，NIST 官方防火墙规则）
| 模式 | 30 秒内最多请求 | 自动采用的请求间隔 |
|---|---|---|
| 无 API Key | 5 次 | 6.0 秒/次（30/5，官方推荐 sleep 6s） |
| 有 API Key | 50 次 | 0.6 秒/次（30/50），代码兜底不低于 1.0s |

- 超过窗口会被 NIST 防火墙返回 429 / 403，代码自动等待 30s 后重试。
- 间隔可通过 `--sleep` 手动覆盖；不传则按有无 Key 自动取值。
- 最佳实践：首次全量回填一次；之后用 `lastModified` 增量同步，每 2 小时最多一次自动请求。
- Key 绑定单个邮箱、不可共享；激活链接 7 天有效，丢失无找回渠道。

### 合规声明（必须保留）
本工具使用 NVD API 数据，每次运行、每份报告、对外发布的产品界面都必须显著展示：

> This product uses data from the NVD API but is not endorsed or certified by the NVD.

不得使用 NVD 名义暗示官方背书；数据来源可标注 NVD。

## 输入参数
- `--target`：域名、IP 或完整 URL（必填）
- `--mode`：`medium-high` 或 `all`（默认 medium-high）
- `--days`：增量拉取最近 N 天 CVE（默认 7）
- `--full`：全量拉取 NVD（忽略 --days，耗时长）
- `--api-key`：NVD API Key（环境变量 `NVD_API_KEY`，无 Key 限速严格）
- `--sleep`：覆盖 NVD 请求间隔（秒）；不传按有无 Key 自动取官方推荐值
- `--keyword`：按产品名关键词查 NVD（如 `django`），忽略时间窗口；不传则先指纹、自动取主组件名作为关键词
- `--cwe-yaml`：CWE 过滤清单 yaml 路径（默认 `config/cwe_filter.yaml`）
- `--skip-nvd`：跳过拉取，直接用本地缓存
- `--install-nuclei`：仅在用户明确同意后，尝试用 go install 安装 nuclei；不带则绝不自动安装
- `--confirm-authorized`：授权确认开关（必带；目标须已在官方授权表单声明并写入本机授权文件）
- `--skip-config-check`：跳过 HTTP 服务器配置风险检测（config_check.py）
- `--skip-basic-patrol`：跳过通用基础巡检（basic_check.sh）
- `--skip-cache-poison`：跳过缓存投毒无害化探测（cache_poison_scan.sh）

## 执行流程
1. **指纹识别（先做）**：HTTP 响应头、Cookie、页面特征、常见路径探测，输出组件名+版本。探针只认 200 真实命中，排除 301/302 补斜杠跳转造成的误报。
2. **拉取情报**：默认按指纹主组件名作为 `keywordSearch` 查 NVD（比按时间窗全量拉取更精准、更快）；也可用 `--keyword` 显式指定或 `--days/--full` 走时间窗。按 CWE 过滤注入类（SQL 注入/XSS/命令注入/代码注入/SSRF/路径遍历/反序列化等），按模式过滤 CVSS 等级，本地 JSON 缓存。
3. **CVE 匹配**：组件名与 NVD CPE product 比对（独立词精确匹配，排除 `django_crm`/`django-anymail` 等同名生态包），再按版本范围比对；版本未知时保守保留并标注待复核。
4. **Nuclei 验证**：在本地模板库索引中定位命中 CVE 的 http 传统模板并用 `-t` 传入执行（仅 `-id` 在 `.nuclei-ignore`/dast 目录下会被排除，不可靠）。`dast/` 模板依赖爬取/fuzz 上下文，单 URL 直接跑不起来，单列"仅有 dast、未直接验证"；本地无模板的 CVE 也单列。未安装 nuclei 时退化为纯情报匹配。
5. **HTTP 服务器配置风险检测（config_check.py，自研）**：仅读响应外显特征，检测安全响应头缺失（X-Frame-Options/X-Content-Type-Options/CSP/Referrer-Policy/HSTS）、Server 头版本泄露、X-Powered-By 技术栈泄露、Cookie 缺 Secure/HttpOnly、CORS `*`+credentials、TRACE 方法。目标 443 不通时自动回退 http。
6. **通用基础巡检（basic_check.sh）**：HTTPS 可用性与 301 跳转 → 安全响应头逐项 → soft-404 基线（状态码|大小|MD5）→ 敏感路径比对（.env/.git/backup.zip 等）→ /admin/login/ 独立页面 → DEBUG 模式。soft-404 基线比对防误报，禁止"200 即暴露"。
7. **缓存投毒无害化探测（cache_poison_scan.sh）**：缓存环境前提（Cache-Control/Vary）→ 10 个候选头反射探测 → 重定向投毒面 → 二次请求确认残留。测试值只用无害域名 `wcp-test.example.com`，不注入攻击性 payload。
8. **报告**：输出 Markdown（人读）+ JSON（机器读），含已验证漏洞、Nuclei 验证覆盖情况、HTTP 配置风险表、基础巡检结果、缓存投毒结果、待复核情报、命中 CPE、修复参考链接。

### 退出码（供 cron/CI）
- `0`：无高危命中；`1`：存在高危（basic_check 命中 / cache_poison 命中 / config_check 出现 HIGH/CRITICAL）；`2`：未带 `--confirm-authorized` 拒绝运行。

## 三个融合子模块的分工
| 模块 | 覆盖什么 | 覆盖盲区 |
|---|---|---|
| NVD 情报 + Nuclei | 已知 CVE、公开配置错误模板 | 逻辑漏洞、被 soft-404 掩盖的问题 |
| config_check.py | 响应头/Cookie/CORS/TRACE 等外显配置 | 读不到本机 nginx/apache 配置文件 |
| basic_check.sh | HTTPS、敏感路径泄露、DEBUG、admin 暴露 | 需登录态的后台问题 |
| cache_poison_scan.sh | 缓存键/头反射/重定向投毒 | 需特定 Cookie、多步 gadget 链（建议人工 Burp 复核） |

## 目录结构
```
vuln-scan/
├── SKILL.md
├── config/cwe_filter.yaml      # 关注的 CWE 与等级集合
├── scripts/
│   ├── main.py                 # 主入口，串联全流程（含三个子模块开关）
│   ├── fetch_nvd.py           # NVD API 拉取、过滤、缓存
│   ├── fingerprint.py         # 目标指纹识别
│   ├── match_cve.py           # 组件 ↔ CVE CPE 版本匹配
│   ├── run_nuclei.py          # 调用 nuclei 低速率验证
│   ├── config_check.py        # 自研 HTTP 服务器配置风险检测
│   ├── basic_check.sh         # 通用基础巡检（HTTPS/安全头/敏感路径/DEBUG/admin）
│   ├── cache_poison_scan.sh   # 缓存投毒无害化探测
│   └── report.py              # Markdown / JSON 报告
├── references/
│   ├── patrol_methodology.md        # 通用巡检方法论（判定标准/风险分级/修复模板）
│   └── cache_poison_methodology.md  # 缓存投毒原理/五步 SOP/防误报矩阵
├── cache/                      # NVD 本地缓存
└── reports/                    # 扫描报告输出
```

## 运行示例
```bash
# 模式一：仅中/高/严重；先指纹，自动按主组件名查 NVD
python3 scripts/main.py \
  --target example.com \
  --mode medium-high \
  --confirm-authorized

# 显式按产品名查 NVD（如已知是 Django）
python3 scripts/main.py \
  --target example.com \
  --mode medium-high \
  --keyword django \
  --confirm-authorized

# 模式二：全等级，全量时间窗 NVD
python3 scripts/main.py \
  --target 192.168.1.10 \
  --mode all \
  --full \
  --confirm-authorized

# 复用本地缓存，不重新请求 NVD（改报告/复测时用）
python3 scripts/main.py \
  --target example.com \
  --mode medium-high \
  --skip-nvd \
  --confirm-authorized

# 用户明确同意后，尝试用 go install 安装 nuclei（不带则不安装）
python3 scripts/main.py \
  --target example.com \
  --mode medium-high \
  --install-nuclei \
  --confirm-authorized

# 只跑 NVD 情报 + Nuclei，跳过三个配置/巡检子模块
python3 scripts/main.py \
  --target example.com \
  --mode medium-high --skip-nvd \
  --skip-config-check --skip-basic-patrol --skip-cache-poison \
  --confirm-authorized
```

## 独立运行子脚本（可不走主入口）
```bash
# 基础巡检（HTTPS/安全头/敏感路径/DEBUG/admin）
bash scripts/basic_check.sh <URL> [-o 报告.md] [--timeout 15] [--quiet]

# 缓存投毒无害化探测
bash scripts/cache_poison_scan.sh <URL> [-o 报告.md] [--timeout 15] [--quiet]

# HTTP 配置风险检测
python3 scripts/config_check.py <URL>
```
两个 shell 脚本退出码 `0`=无高危、`1`=有高危；soft-404 基线比对与无害测试值见 `references/` 下两份方法论。

## Nuclei 安装（由用户选择是否安装）

nuclei 是可选组件：不安装时本 skill 仍可完整跑通情报匹配，只是不做主动验证。检测到未安装时，扫描结束会打印安装提示，**是否安装由用户决定，工具绝不自动安装**。

### 两种安装方式
1. **官方预编译二进制（推荐，网络受限时首选）**
   - 到 https://github.com/projectdiscovery/nuclei/releases 下载对应平台资产（如 `nuclei_<版本>_linux_amd64.zip`）
   - 解压、`chmod +x nuclei`，放到 PATH（如 `~/bin` 或 `/usr/local/bin`）
2. **go install**
   - `go install github.com/projectdiscovery/nuclei/v2/cmd/nuclei@latest`
   - 仅在用户明确同意后，可加 `--install-nuclei` 让主入口尝试此方式；失败可改用方式 1

### 安装后必做
```bash
nuclei -update-templates        # 首次安装需拉取模板库
# 若自动更新被 api.github.com 限流，可手动浅克隆：
# git clone --depth 1 https://github.com/projectdiscovery/nuclei-templates.git ~/nuclei-templates
```
- 模板库默认在 `~/nuclei-templates`；也可用环境变量 `NUCLEI_TEMPLATES_DIR` 指定。
- 仅 `http/` 目录的传统模板可对单 URL 直接验证；`dast/` 模板需爬取/fuzz 上下文，本 skill 不直接执行。

## 依赖
- Python 3.10+，`requests`、`packaging`、`pyyaml`
- bash + curl + md5sum（macOS 自动回退 `md5 -q`；Windows 用 Git Bash）——供两个巡检脚本
- 可选：`nuclei`（未安装时仅做情报匹配，不影响流程；安装见上节）
- NVD API Key（可选，强烈建议申请：https://nvd.nist.gov/developers/request-an-api-key）
- 合规：使用 NVD 数据须保留声明 "This product uses data from the NVD API but is not endorsed or certified by the NVD."

## 输出说明
- **已验证漏洞**：Nuclei 模板命中，附 CVE、CWE、命中组件、描述、参考链接。
- **HTTP 配置风险**：config_check.py 检出的安全头/版本泄露/Cookie/CORS/TRACE 项，按 HIGH/MEDIUM/LOW 分级。
- **基础巡检 / 缓存投毒**：两个 shell 脚本的原始报告全文并入主报告，含 soft-404 基线、判定表、修复建议。
- **情报匹配未验证**：组件版本命中 CPE 范围但 nuclei 未命中，需人工复核，不直接判定为存在漏洞。
- 误报来源：指纹版本识别错误、CPE 条件不精确、soft-404 被覆盖；报告中所有"未验证/需核查"项不得直接当作漏洞结论。

## 边界与合规重申
- 全程非侵入、低速率、无破坏性 payload；不等于完整渗透测试。
- 缓存投毒只用无害测试域名，不构造可实际污染的恶意请求；命中后建议人工在 Burp 复核。
- 仅扫描自有/已授权目标；禁止爆破、上传 webshell、删改数据、拒绝服务。

## 后续可扩展
- 接入 CNVD / CNNVD 国内漏洞库
- CISA KEV 已被利用漏洞优先标记
- 登录态扫描（Cookie / Token）
- 历史扫描结果对比与趋势
- 定时增量同步
- 手动输入版本号按 CPE 精确过滤；dast 模板带爬取上下文验证
