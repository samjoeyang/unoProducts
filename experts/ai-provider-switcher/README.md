# 模型供应商切换管家 (AI Provider Switcher)

统一记录多家 AI API 供应商的密钥与模型清单，切换前先做连通与余额体检，一键改写 Claude Code 或 Codex 配置。

## 类型

Agent 型（单个 AI 专家）

## 功能

- **供应商档案管理**：内置 19 家主流供应商 base_url 预设（OpenAI/Anthropic/DeepSeek/智谱/Kimi/通义/硅基流动/火山方舟/腾讯混元等），报名字即可建档；注册表存于 `~/.workbuddy/provider-switcher/registry.json`（权限 600），技能更新不丢数据。凭据通过包内 `.mcp.json` 按官方「声明方式」声明的 tokenSchema 授权表单收集，仅存储在本机 `~/.workbuddy`，不经过对话。
- **模型清单自动获取**：录入后自动拉取 `/v1/models`（兼容 Bearer 与 x-api-key 鉴权），二次确认后写入档案。
- **可用性体检**：连通性 → 余额（尽力查询）→ 目标模型最小真实调用（max_tokens=1），把 key 无效、余额不足、模型不存在、限流挡在写入之前；体检未通过不写入。
- **配置一键切换**：改写 `~/.claude/settings.json`（含 sonnet/opus/haiku 档位映射，清上一家残留键，保留其余设置）与 `~/.codex/config.toml`（文本手术更新 provider 块与顶层 model_provider/model，其余段落原样保留），写前自动备份。
- **状态查询**：随时报告 Claude Code / Codex 当前实际指向哪家供应商、哪个模型。

## 使用示例

- 帮我添加一个新的 API 供应商，并切换 Claude Code 到它
- 我现在 Claude Code 和 Codex 用的是哪家供应商？
- 列出我保存的所有供应商和模型清单

## 头像

头像已自动生成在 `avatars/` 目录下。如需替换为自定义头像，要求：
- 格式：PNG（推荐）或 JPG
- 尺寸：512×512 px
- 大小：单张不超过 500KB

## 安装

将专家包目录放到专家目录下：

```
/Users/samjoeyang/.workbuddy/plugins/marketplaces/my-experts/plugins/ai-provider-switcher/
```

然后运行注册命令使其可见：

```bash
python3 scripts/register_expert.py <expert-dir>
```

## 打包分享

```bash
python3 <expert-manager>/scripts/package_expert.py <expert-dir> <output-dir>
```
