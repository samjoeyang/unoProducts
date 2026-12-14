# 网站漏洞扫描管家（website-vuln-scan）

面向自有或已授权网站的漏洞情报匹配 + 低影响扫描 + 安全巡检融合专家。强制授权确认，非侵入低速率，输出综合 Markdown / JSON 漏洞报告。

## 类型

Agent 型（单个 AI 专家）

## 功能

捆绑 `skills/vuln-scan`，提供四层能力：

1. **漏洞情报匹配**：组件指纹识别 → 按主组件名查 NVD → CWE 过滤注入类 → CVSS 等级过滤 → CPE 独立词精确匹配 + 版本范围比对，本地 JSON 缓存。
2. **低速率主动验证**：用本地 nuclei `http/` 模板对命中 CVE 做 `-t` 验证；dast 模板与无模板 CVE 单列；未装 nuclei 时退化为纯情报匹配，不自动安装。
3. **三层安全巡检**：HTTP 配置风险（安全头 / 版本泄露 / Cookie / CORS / TRACE）、通用基础巡检（HTTPS / soft-404 / 敏感路径 / DEBUG / admin）、缓存投毒无害化探测。
4. **双模式报告**：`medium-high`（日常巡检）与 `all`（全等级审计），输出 Markdown + JSON，区分"已验证漏洞 / 情报未验证 / 配置风险"。

硬约束：`--confirm-authorized` 必带；禁止爆破、webshell、删改数据、DoS；NVD 合规声明随每次运行与每份报告展示。

## 鉴权声明（官方声明方式）

扫描目标与授权依据通过专家包根目录 `.mcp.json` 按官方「声明方式」声明的 `x-workbuddy.auth.tokenSchema` 授权表单收集：用户连接专家时在官方弹窗中填写扫描目标、授权依据、扫描模式与可选 NVD API Key，经环境变量注入本地 MCP 服务（`skills/vuln-scan/scripts/vulnscan_mcp.py`），由 `declare_target_authorization` 工具写入本机授权文件 `~/.workbuddy/vuln-scan/authorization.json`（权限 600）——全程不经过对话。专家不在对话中索要、确认或转述任何授权信息；`main.py` 读取本机授权文件完成授权硬校验，未在表单声明的目标由主入口直接拒绝。

## 使用示例

- 帮我扫描我授权的网站 example.com，检查漏洞和安全配置风险
- 看看这个网站的 HTTPS、安全头和敏感路径有没有问题
- 把刚才的扫描结果整理成可交付的漏洞报告和修复建议

## 头像

头像已自动生成在 `avatars/` 目录下。如需替换为自定义头像，要求：
- 格式：PNG（推荐）或 JPG
- 尺寸：512×512 px
- 大小：单张不超过 500KB

## 安装

将专家包目录放到专家目录下：

```
/Users/samjoeyang/.workbuddy/plugins/marketplaces/my-experts/plugins/website-vuln-scan/
```

然后运行注册命令使其可见：

```bash
python3 scripts/register_expert.py <expert-dir>
```

## 打包分享

```bash
python3 scripts/package_expert.py <expert-dir>
```

## 合规

使用 NVD API 数据，但不受 NVD 背书或认证（This product uses data from the NVD API but is not endorsed or certified by the NVD.）。
