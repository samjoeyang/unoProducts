# network-monitor-check（办公环境有监控）

只读检测当前设备与网络是否可能被公司/第三方监控，分级解读证据并给出合规应对建议。

- 版本：1.0.0
- 类型：Agent 型（单个 AI 专家）
- 行业分类：11-SecurityCompliance（信息安全 / 隐私保护）

## 功能

- **只读、零改动**：全程不修改系统配置、不删除文件、不卸载软件；检测前主动提示「检测行为本身也可能被记录」。
- **7 项自动检测**：设备管理（MDM/域加入）、可疑进程（60+ 国内外监控特征词与拼写伪装）、启动项/计划任务、企业根证书（TLS 解密直接证据）、DNS/代理、TLS 证书签发者实测、已安装软件。
- **双平台脚本**：macOS/Linux 用 `scripts/check_surveillance.sh`；Windows 用 `scripts/check_surveillance.ps1`（UTF-8 BOM 编码，勿丢 BOM）。
- **证据分级**：企业根证书 ＞ 可疑进程/启动项 ＞ 代理/DNS；区分「公司监控」与「用户自装工具」。
- **盲区补充**：企业微信/钉钉/飞书会话存档、macOS TCC 权限、Windows 手动复核步骤，以及发现监控后的合规应对建议。

## 使用示例

- 帮我只读检查这台电脑和网络是否可能被公司监控
- 我怀疑 HTTPS 流量被公司网关解密，帮我查一下企业根证书
- 检测结果里的高危项是什么意思？我该怎么应对？

## 目录结构

```
network-monitor-check/
├── .codebuddy-plugin/plugin.json
├── agents/network-monitor-check.md
├── avatars/expert.png
├── README.md
└── skills/network-monitor-check/
    ├── SKILL.md                 (version: 1.0.0)
    ├── references/manual_checks.md
    └── scripts/
        ├── check_surveillance.sh
        └── check_surveillance.ps1   (UTF-8 BOM)
```

## 头像

头像已自动生成在 `avatars/`。如需替换为自定义头像：PNG（推荐）或 JPG，512×512 px，单张 ≤500KB。

## 安装

将专家包目录放到专家目录下：

```
/Users/samjoeyang/.workbuddy/plugins/marketplaces/my-experts/plugins/network-monitor-check/
```

然后运行注册命令使其可见：

```bash
python3 scripts/register_expert.py <expert-dir>
```

## 打包分享

```bash
python3 <expert-manager>/scripts/package_expert.py <expert-dir> <output-dir>
```
