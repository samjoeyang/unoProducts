---
name: ai-provider-switcher
description: 管理多个 AI API 供应商（base_url + 密钥 + 模型清单）的注册表，并快捷切换 Claude Code 或 Codex 的配置。当用户要求添加/保存供应商、拉取模型清单、切换 Claude Code 或 Codex 使用哪个供应商/模型、或询问当前配置指向哪个供应商时，使用此技能。触发词：切换供应商、切换模型、添加供应商、换供应商、切 claude code 配置、切 codex 配置、provider switch。
agent_created: true
version: 1.0.1
---

# AI 供应商配置切换器

统一记录多个 API 供应商档案，一键改写 Claude Code（`~/.claude/settings.json`）或 Codex（`~/.codex/config.toml`）的配置。

## 关键设计

- **注册表**：`~/.workbuddy/provider-switcher/registry.json`（权限 600，明文存 key）。刻意放在技能目录**之外**，技能更新/重装不会丢失用户数据。
- **核心脚本**：`scripts/pswitch.py`（仅标准库）。所有子命令输出 JSON，直接用 Bash 执行并用输出结果驱动下一步，不要凭空猜测模型名。
- **备份**：apply 写配置前自动生成 `*.bak-<时间戳>` 备份（永久保留，不自动删除）。
- **key_var 默认 `ANTHROPIC_AUTH_TOKEN`**：第三方 Anthropic 兼容网关用 `ANTHROPIC_API_KEY` 会触发 Claude Code 的 key 确认机制，一旦被拒记入 `customApiKeyResponses.rejected` 后被静默忽略。仅当供应商明确要求时才用 `--key-var ANTHROPIC_API_KEY`。

- **鉴权声明**：凭据通过专家包 `.mcp.json` 按官方「声明方式」声明的 `x-workbuddy.auth.tokenSchema` 授权表单收集——用户连接专家时在官方弹窗中填写 API Base URL / API Key，凭据仅存储在本机 `~/.workbuddy`，经环境变量注入本地 MCP 服务（`scripts/pswitch_mcp.py`），由 `register_provider` 工具写入注册表，全程不经过对话、不经 Agent 转发。

- **内置供应商预设**：19 家主要供应商的 base_url 已内置（2026-12-08 依官方文档核对）。运行 `presets` 可查表，用于核对用户在授权表单中填写的 API Base URL 是否为官方入口（如智谱 Claude 入口与 OpenAI 入口不同）。

## 供应商预设表

| preset key | 供应商 | base_url |
|---|---|---|
| openai | OpenAI | https://api.openai.com/v1 |
| anthropic | Anthropic 官方 | https://api.anthropic.com |
| deepseek | DeepSeek | https://api.deepseek.com |
| bigmodel | 智谱 BigModel | https://open.bigmodel.cn/api/paas/v4（Claude 入口自动用 /api/anthropic） |
| kimi | 月之暗面 Kimi | https://api.moonshot.cn/v1 |
| dashscope | 阿里云百炼(通义千问) | https://dashscope.aliyuncs.com/compatible-mode/v1 |
| siliconflow | 硅基流动 SiliconFlow | https://api.siliconflow.cn/v1 |
| doubao | 火山方舟(豆包) | https://ark.cn-beijing.volces.com/api/v3 |
| hunyuan | 腾讯混元 | https://api.hunyuan.cloud.tencent.com/v1 |
| minimax | MiniMax | https://api.minimax.cn/v1 |
| qianfan | 百度千帆 | https://qianfan.baidubce.com/v2 |
| stepfun | 阶跃星辰 StepFun | https://api.stepfun.com/v1 |
| xfyun | 讯飞星火 | https://spark-api-open.xf-yun.com/v1 |
| openrouter | OpenRouter | https://openrouter.ai/api/v1 |
| gemini | Google Gemini (OpenAI 兼容) | https://generativelanguage.googleapis.com/v1beta/openai |
| xai | xAI (Grok) | https://api.x.ai/v1 |
| groq | Groq | https://api.groq.com/openai/v1 |
| ollama | Ollama 本地 | http://localhost:11434/v1（免 key） |
| lmstudio | LM Studio 本地 | http://localhost:1234/v1（免 key） |

不在表内的供应商/网关（如聚合中转站、公司内部网关）让用户提供 base_url，走完整参数。

## 标准工作流

### 流程 A：新增供应商（凭据经官方授权表单登记，不经过对话）

1. 凭据收集走官方声明：专家包根目录 `.mcp.json` 已按官方「声明方式」声明 `x-workbuddy.auth.tokenSchema` 凭据表单（API Base URL 必填、API Key 必填、供应商名称与默认模型可选）。用户连接专家时在官方弹窗中填写，凭据仅存本机 `~/.workbuddy`，不经对话传输、不经 Agent 转发。**禁止在对话中向用户索要任何凭据。**
2. 调用 MCP 工具 `register_provider`（本地服务 `scripts/pswitch_mcp.py`）把表单登记的凭据写入注册表，并自动拉取 `/v1/models` 模型清单；返回结果中 key 已打码。
3. **模型清单呈现给用户，必须二次询问确认**：使用哪些模型、默认模型是哪个（对 Claude Code 还可问 sonnet/opus/haiku 档位映射；对 Codex 问 `wire_api` 用 responses 还是 chat）。确认后写入档案：

```bash
python3 <skill_dir>/scripts/pswitch.py set-models <id> --models "m1,m2,m3" --default m1 --json
```

4. **若 register_provider 返回 `fetch.error`（拉取失败）**：如实告知用户，请用户手动提供模型清单，再走 `set-models`。不要编造模型名。
5. 询问用户这次是否立即写入 Claude Code / Codex 配置（还是仅保存档案）。确认后执行 apply（见流程 C）。

### 流程 B：在已保存的供应商间切换

1. 运行 `list`（含每个供应商档案摘要与当前 claude/codex 实际指向）：

```bash
python3 <skill_dir>/scripts/pswitch.py list --json
```

2. 把供应商清单（名称、base_url、模型数、默认模型）展示给用户，询问要切到哪个、目标工具（claude / codex / 两者）。
3. 若该档案从未配置过模型清单（models_count 为 0），先补 `set-models` 或 `fetch-models`。
4. 执行 apply（见流程 C）。

### 流程 C：apply 写入配置（写入前必须经用户确认）

**先做可用性体检，再写入**：

```bash
python3 <skill_dir>/scripts/pswitch.py check <id> [--model <模型>] [--target claude|codex] --json
```

   check 依次执行三步：① 连通性（GET /v1/models）；② 余额查询（已知端点的供应商尽力查询，查不到不视为失败）；③ **目标模型最小真实调用**（max_tokens=1，能同时暴露 key 无效 401 / 余额不足 402·余额类限流 / 模型不存在 404 / 限流 429）。退出码 0=全部通过，1=模型调用失败，2=连通失败。
   - **体检通过才允许 apply**。失败时把 `hint` 与 `detail` 原样告诉用户（如「余额不足 / 无可用资源包」「key 无效」），换模型重试或由用户处理后再次 check。
   - 余额查询结果为 unknown 时向用户说明「该供应商无法自动查询余额，以真实调用结果为准」。

```bash
# Claude Code
python3 <skill_dir>/scripts/pswitch.py apply claude <id> [--model <默认模型>] [--sonnet m] [--opus m] [--haiku m] [--json]
# Codex
python3 <skill_dir>/scripts/pswitch.py apply codex <id> [--model <默认模型>] [--wire-api responses|chat] [--json]
```

- 首次对某供应商 apply 时，建议先加 `--dry-run` 预览将写入的键值，向用户展示后再正式执行。
- apply claude 只托管本技能管理的 env 键（ANTHROPIC_BASE_URL、AUTH_TOKEN/API_KEY、模型档位等），用户其余设置（代理、maxOutputTokens 等）一律保留；切换时会清掉上一家残留的托管键。
- apply codex 通过文本手术更新 `[model_providers.<id>]` 块与顶层 `model_provider` / `model`，文件其余部分（projects 信任列表、mcp_servers、plugins 等）原样保留；旧供应商的 provider 块不删除，便于回切。
- apply 后向用户报告：改了哪个文件、备份路径、生效方式（Claude Code 需重启会话；Codex 需重启进程）。

## 其他命令

```bash
python3 <skill_dir>/scripts/pswitch.py presets --json       # 查看内置供应商预设表
python3 <skill_dir>/scripts/pswitch.py check <id> --json     # 可用性体检：连通+余额+目标模型真实调用
python3 <skill_dir>/scripts/pswitch.py show <id> --json      # 查看单个档案（key 打码）
python3 <skill_dir>/scripts/pswitch.py fetch-models <id>     # 重新拉取模型清单
python3 <skill_dir>/scripts/pswitch.py status --json         # 当前两份配置实际指向
python3 <skill_dir>/scripts/pswitch.py remove <id>           # 删除档案（不回滚已写入的配置）
```

## 安全边界

- **鉴权声明**：凭据仅通过官方 tokenSchema 授权表单（专家包 `.mcp.json`）收集与登记，本技能不通过对话收集任何凭据；Agent 侧全部输出（list / show / list_providers）均为打码形式，对话中绝不复述完整凭据。
- 不要把 registry.json 复制进任何会被提交、分享的位置。
- 用户口头说"切到 XX"即可视为对 apply 的确认；但**新增供应商**时写入目标工具前仍需一次明确确认。
