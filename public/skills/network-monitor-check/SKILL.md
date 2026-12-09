---
name: network-monitor-check
version: 1.0.0
description: 办公环境有监控——检测当前设备与网络环境是否可能被公司/第三方监控（skill 花名：办公环境有监控）。当用户怀疑办公环境或网络被监控、想自查电脑是否装了监控软件、想确认 HTTPS 流量是否被公司网关解密审计、询问"我在公司是否被监视/上网记录是否被看/电脑有没有被装监控"时使用。只做只读检测，不修改系统，并给出整改建议。
---

# 办公环境有监控（network-monitor-check）

## 核心原则

- **只读检测**：所有检查均为只读操作，绝不修改系统配置、不删除文件、不卸载软件。
- **提前告知**：运行检测前告知用户——监控软件通常也会记录本次检测行为本身；若怀疑被重点监控，建议在个人设备上核对本 skill 再回公司设备操作。
- **证据分级**：企业根证书（TLS 解密）> 可疑进程/启动项 > 代理/DNS 异常。前者是审计的直接证据，后者只是间接信号。

## 检测流程

### 第零步：确认用户操作系统

先确认用户设备系统（询问或用 `uname -s`/`$env:OS` 探测），按下表选择脚本：

| 操作系统 | 脚本 | 运行方式 |
|---|---|---|
| macOS / Linux | `scripts/check_surveillance.sh` | `bash scripts/check_surveillance.sh [测试域名]` |
| Windows | `scripts/check_surveillance.ps1` | `powershell -ExecutionPolicy Bypass -File scripts/check_surveillance.ps1 -TargetDomain www.baidu.com`（建议管理员 PowerShell，可查全服务列表） |

两个脚本输出格式一致：`[高危]`/`[警告]`/正常 三级，末尾风险汇总。

### 第一步：运行自动检测脚本

脚本覆盖 7 项检查，按系统自动适配具体实现：

1. **设备管理**：macOS 查 MDM 描述文件；Linux 查 systemd 服务单元；Windows 查域加入/MDM 注册（dsregcmd）
2. **可疑进程**：60+ 国内外监控软件特征词（深信服、网康、iMonitor、Teramind、奇安信、CrowdStrike 等）+ 拼写伪装（svch0st 类）
3. **启动项/计划任务**：macOS LaunchDaemons/LaunchAgents；Linux systemd/cron；Windows 服务+Run 注册表+启动文件夹
4. **企业根证书**（重点，TLS 解密审计的直接证据）：macOS 系统钥匙串逐张解析；Linux 自定义 CA 目录逐张解析；Windows 机器/用户根存储对照公共 CA 白名单
5. **DNS/代理**：各系统 DNS 与网关比对、系统/环境变量代理、Windows 额外查 WPAD/PAC
6. **TLS 证书签发者实测**：直连失败时 macOS 经系统代理回退、Linux 继承环境变量代理
7. **已安装软件**：macOS /Applications；Linux dpkg/rpm+/opt；Windows 卸载注册表（含发布者）

Windows 脚本为 UTF-8 BOM 编码，勿在传输/保存时丢失 BOM（否则 Windows PowerShell 5.1 中文乱码）。

### 第二步：结果解读

- **企业根证书高危**：签发者含公司名/网关设备名（如深信服、Sangfor、网康）→ HTTPS 流量正被解密审计，所有网页访问内容（含密码表单提交的站点名）公司可查。用户自装的工具（Charles、mitmproxy）也会触发，需结合询问用户区分。
- **127.0.0.1 系统代理**：多为用户自装 Clash/Surge，也可能是企业策略，需询问用户是否自己装过。
- **DNS 指向网关**：仅说明访问域名记录在网关可见，不代表内容被解密。
- **进程误报**：关键词匹配可能误中，已用词边界（`\bedr\b` 等）修正常见项；出现新误报时调整脚本关键词表（.sh 中 `KEYWORDS`、.ps1 中 `$Keywords`，两表保持同步）。

### 第三步：补充手动检查 + 给出建议

自动检测无法覆盖的项目与整改建议见 [references/manual_checks.md](references/manual_checks.md)：
- 通用 IM 办公软件（企业微信会话存档等）的聊天审计——无客户端痕迹，只能靠政策确认
- macOS 屏幕录制/辅助功能权限自查（TCC）
- Windows 手动检查步骤
- 发现监控后的应对建议与合法性边界（中国大陆语境）

## 输出要求

最终回复须包含：检测结论（分级）、逐项证据解读、区分"公司监控"与"用户自装工具"的待确认问题、针对性建议。不输出脚本原始完整日志，只提炼关键行。
