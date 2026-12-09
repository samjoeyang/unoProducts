#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
pswitch.py - AI 供应商配置切换器（Claude Code / Codex）

统一记录多个 API 供应商（base_url + apikey + 模型清单）到固定注册表，
支持:
  add          新增/更新供应商档案，并自动拉取 /v1/models 模型清单
  list         列出所有已保存供应商
  show         查看单个供应商详情
  set-models   把用户确认后的模型清单与默认模型写入档案
  fetch-models 重新拉取模型清单
  apply        把某供应商写入 Claude Code 或 Codex 配置
  status       检测当前 claude/codex 配置实际指向哪个供应商
  remove       删除供应商档案

注册表位置: ~/.workbuddy/provider-switcher/registry.json（权限 600，明文存 key）
所有子命令支持 --json 输出，供 Agent 解析；apply 支持 --dry-run 预览。
仅依赖 Python 3 标准库。
"""

import argparse
import getpass
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime

REGISTRY_DIR = os.path.expanduser("~/.workbuddy/provider-switcher")
REGISTRY_PATH = os.path.join(REGISTRY_DIR, "registry.json")

CLAUDE_SETTINGS = os.path.expanduser("~/.claude/settings.json")
CODEX_CONFIG = os.path.expanduser("~/.codex/config.toml")

# Claude Code settings.json 中由本工具托管管理的 env 键
CLAUDE_MANAGED_ENV_KEYS = [
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_BASE_URL",
    "ANTHROPIC_MODEL",
    "ANTHROPIC_DEFAULT_SONNET_MODEL",
    "ANTHROPIC_DEFAULT_SONNET_MODEL_NAME",
    "ANTHROPIC_DEFAULT_OPUS_MODEL",
    "ANTHROPIC_DEFAULT_OPUS_MODEL_NAME",
    "ANTHROPIC_DEFAULT_HAIKU_MODEL",
    "ANTHROPIC_DEFAULT_HAIKU_MODEL_NAME",
    "ANTHROPIC_DEFAULT_FABLE_MODEL",
    "ANTHROPIC_DEFAULT_FABLE_MODEL_NAME",
    "ANTHROPIC_SMALL_FAST_MODEL",
]

TIERS = ["sonnet", "opus", "haiku", "fable"]

# 主要供应商 base_url 预设（2026-12-08 依官方文档核对：火山引擎供应商列表 /
# 阿里云百炼 / 硅基流动官方文档；bigmodel 的 anthropic 入口为本机实测）。
# 字段: name 显示名; base_url 拉模型+默认双端入口; claude_base_url/codex_base_url
# 两工具入口不同时覆盖; default_key 本地服务可免 key。
PRESETS = {
    "openai": {"name": "OpenAI", "base_url": "https://api.openai.com/v1"},
    "anthropic": {"name": "Anthropic 官方", "base_url": "https://api.anthropic.com"},
    "deepseek": {"name": "DeepSeek", "base_url": "https://api.deepseek.com"},
    "bigmodel": {"name": "智谱 BigModel", "base_url": "https://open.bigmodel.cn/api/paas/v4",
                 "claude_base_url": "https://open.bigmodel.cn/api/anthropic"},
    "kimi": {"name": "月之暗面 Kimi", "base_url": "https://api.moonshot.cn/v1"},
    "dashscope": {"name": "阿里云百炼(通义千问)", "base_url": "https://dashscope.aliyuncs.com/compatible-mode/v1"},
    "siliconflow": {"name": "硅基流动 SiliconFlow", "base_url": "https://api.siliconflow.cn/v1"},
    "doubao": {"name": "火山方舟(豆包)", "base_url": "https://ark.cn-beijing.volces.com/api/v3"},
    "hunyuan": {"name": "腾讯混元", "base_url": "https://api.hunyuan.cloud.tencent.com/v1"},
    "minimax": {"name": "MiniMax", "base_url": "https://api.minimax.cn/v1"},
    "qianfan": {"name": "百度千帆", "base_url": "https://qianfan.baidubce.com/v2"},
    "stepfun": {"name": "阶跃星辰 StepFun", "base_url": "https://api.stepfun.com/v1"},
    "xfyun": {"name": "讯飞星火", "base_url": "https://spark-api-open.xf-yun.com/v1"},
    "openrouter": {"name": "OpenRouter", "base_url": "https://openrouter.ai/api/v1"},
    "gemini": {"name": "Google Gemini (OpenAI 兼容)", "base_url": "https://generativelanguage.googleapis.com/v1beta/openai"},
    "xai": {"name": "xAI (Grok)", "base_url": "https://api.x.ai/v1"},
    "groq": {"name": "Groq", "base_url": "https://api.groq.com/openai/v1"},
    "ollama": {"name": "Ollama 本地", "base_url": "http://localhost:11434/v1", "default_key": "ollama"},
    "lmstudio": {"name": "LM Studio 本地", "base_url": "http://localhost:1234/v1", "default_key": "lm-studio"},
}


# ---------------------------------------------------------------- registry

def load_registry():
    if not os.path.exists(REGISTRY_PATH):
        return {"version": 1, "providers": {}, "active": {}}
    with open(REGISTRY_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


def save_registry(reg):
    os.makedirs(REGISTRY_DIR, exist_ok=True)
    with open(REGISTRY_PATH, "w", encoding="utf-8") as f:
        json.dump(reg, f, ensure_ascii=False, indent=2)
    os.chmod(REGISTRY_PATH, 0o600)


def now_iso():
    return datetime.now().strftime("%Y-%m-%dT%H:%M:%S")


def sanitize_id(s):
    return re.sub(r"[^a-z0-9_-]", "-", (s or "").lower()).strip("-")


def mask_key(k):
    if not k:
        return ""
    return k[:6] + "..." + k[-4:] if len(k) > 14 else "***"


def backup_file(path):
    """写配置前备份原文件，返回备份路径（保留全部备份，不自动删除）。"""
    if not os.path.exists(path):
        return None
    ts = datetime.now().strftime("%Y%m%d-%H%M%S")
    bak = path + ".bak-" + ts
    with open(path, "rb") as src, open(bak, "wb") as dst:
        dst.write(src.read())
    return bak


# ---------------------------------------------------------------- model fetch

def parse_models_payload(payload):
    """兼容 OpenAI / Anthropic / 少数私有格式，返回模型 id 列表。"""
    if isinstance(payload, dict):
        items = payload.get("data") or payload.get("models") or []
    elif isinstance(payload, list):
        items = payload
    else:
        items = []
    ids = []
    for it in items:
        if isinstance(it, str):
            ids.append(it)
        elif isinstance(it, dict):
            mid = it.get("id") or it.get("name") or it.get("model")
            if mid:
                ids.append(mid)
    seen, out = set(), []
    for m in ids:
        if m not in seen:
            seen.add(m)
            out.append(m)
    return sorted(out)


def fetch_models(base_url, api_key, timeout=20):
    """尝试多种 URL/头部组合拉取模型清单，返回 (models, used_url, used_auth)。"""
    b = base_url.rstrip("/")
    if b.endswith("/v1"):
        urls = [b + "/models"]
    else:
        urls = [b + "/v1/models"]

    header_sets = [
        ("bearer", {"Authorization": "Bearer " + api_key}),
        ("x-api-key", {"x-api-key": api_key, "anthropic-version": "2023-06-01"}),
    ]

    errors = []
    for url in urls:
        for style, headers in header_sets:
            req = urllib.request.Request(url, headers=dict(headers, Accept="application/json"))
            try:
                with urllib.request.urlopen(req, timeout=timeout) as resp:
                    payload = json.loads(resp.read().decode("utf-8"))
                models = parse_models_payload(payload)
                return models, url, style
            except urllib.error.HTTPError as e:
                errors.append(f"{url} [{style}] HTTP {e.code}")
            except Exception as e:  # noqa: BLE001
                errors.append(f"{url} [{style}] {type(e).__name__}: {e}")
    raise RuntimeError("模型清单拉取失败:\n  " + "\n  ".join(errors))


# ---------------------------------------------------------------- claude apply

def apply_claude(reg, p, opts):
    default_model = opts.model or p.get("default_model")
    if not default_model:
        raise RuntimeError("该供应商没有默认模型，请先用 set-models 设置，或用 --model 指定")

    tiers = {}
    for t in TIERS:
        v = getattr(opts, t) or default_model
        tiers[t] = v

    if not os.path.exists(CLAUDE_SETTINGS):
        settings = {}
    else:
        with open(CLAUDE_SETTINGS, "r", encoding="utf-8") as f:
            settings = json.load(f)

    env = settings.setdefault("env", {})
    old_env = {k: env.get(k) for k in CLAUDE_MANAGED_ENV_KEYS if k in env}

    key_var = p.get("key_var", "ANTHROPIC_AUTH_TOKEN")
    new_env = {
        key_var: p["api_key"],
        "ANTHROPIC_BASE_URL": p.get("claude_base_url") or p["base_url"],
        "ANTHROPIC_MODEL": default_model,
    }
    for t in TIERS:
        new_env[f"ANTHROPIC_DEFAULT_{t.upper()}_MODEL"] = tiers[t]
        new_env[f"ANTHROPIC_DEFAULT_{t.upper()}_MODEL_NAME"] = tiers[t]
    if opts.small_fast:
        new_env["ANTHROPIC_SMALL_FAST_MODEL"] = opts.small_fast

    plan = {"target": "claude", "file": CLAUDE_SETTINGS, "set": new_env,
            "remove": [k for k in CLAUDE_MANAGED_ENV_KEYS
                       if k in env and k not in new_env],
            "old": old_env}

    if opts.dry_run:
        return plan

    bak = backup_file(CLAUDE_SETTINGS)

    for k in list(env.keys()):
        if k in CLAUDE_MANAGED_ENV_KEYS and k not in new_env:
            del env[k]
    env.update(new_env)
    with open(CLAUDE_SETTINGS, "w", encoding="utf-8") as f:
        json.dump(settings, f, ensure_ascii=False, indent=2)
        f.write("\n")

    plan["backup"] = bak
    return plan


# ---------------------------------------------------------------- codex apply

def toml_str(v):
    return json.dumps(str(v), ensure_ascii=False)


def set_toml_top_level(text, key, value):
    """更新或插入顶层键（必须位于第一个 table 之前）。"""
    pat = re.compile(rf"^{re.escape(key)}\s*=.*$", re.M)
    line = f'{key} = {toml_str(value)}'
    if pat.search(text):
        return pat.sub(lambda m: line, text, count=1)
    lines = text.split("\n")
    insert_at = len(lines)
    for i, ln in enumerate(lines):
        if ln.lstrip().startswith("["):
            insert_at = i
            break
    lines.insert(insert_at, line)
    return "\n".join(lines)


def replace_codex_provider_block(text, pid, block):
    header = f"[model_providers.{pid}]"
    lines = text.split("\n")
    out, i, removed = [], 0, False
    while i < len(lines):
        if lines[i].strip() == header:
            i += 1
            while i < len(lines) and not lines[i].lstrip().startswith("["):
                i += 1
            removed = True
            continue
        out.append(lines[i])
        i += 1
    text = "\n".join(out)
    if text and not text.endswith("\n"):
        text += "\n"
    text += "\n" + block.rstrip() + "\n"
    return text, removed


def apply_codex(reg, p, opts):
    pid = opts.provider_id or p["id"]
    default_model = opts.model or p.get("default_model")
    if not default_model:
        raise RuntimeError("该供应商没有默认模型，请先用 set-models 设置，或用 --model 指定")
    wire_api = opts.wire_api or p.get("wire_api", "responses")

    block_lines = [
        f"[model_providers.{pid}]",
        f'name = {toml_str(p.get("name") or pid)}',
        f'base_url = {toml_str(p.get("codex_base_url") or p["base_url"])}',
        f'wire_api = {toml_str(wire_api)}',
        "requires_openai_auth = false",
        f'experimental_bearer_token = {toml_str(p["api_key"])}',
    ]
    if p.get("env_key"):
        block_lines.append(f'env_key = {toml_str(p["env_key"])}')
    block = "\n".join(block_lines)

    if not os.path.exists(CODEX_CONFIG):
        raise RuntimeError(f"未找到 {CODEX_CONFIG}，请先安装并运行过 Codex")

    with open(CODEX_CONFIG, "r", encoding="utf-8") as f:
        text = f.read()

    new_text, replaced = replace_codex_provider_block(text, pid, block)
    new_text = set_toml_top_level(new_text, "model_provider", pid)
    new_text = set_toml_top_level(new_text, "model", default_model)

    plan = {"target": "codex", "file": CODEX_CONFIG, "provider_block_id": pid,
            "block": block, "model_provider": pid, "model": default_model,
            "replaced_existing_block": replaced}
    if opts.dry_run:
        return plan

    bak = backup_file(CODEX_CONFIG)
    with open(CODEX_CONFIG, "w", encoding="utf-8") as f:
        f.write(new_text)
    plan["backup"] = bak
    return plan


# ---------------------------------------------------------------- availability check

# 已知官方余额查询端点（2026-12；未列出的供应商返回 unknown，不视为失败）
BALANCE_URLS = {
    "api.deepseek.com": "https://api.deepseek.com/user/balance",
    "api.moonshot.cn": "https://api.moonshot.cn/v1/users/me/balance",
    "api.siliconflow.cn": "https://api.siliconflow.cn/v1/user/info",
    "openrouter.ai": "https://openrouter.ai/api/v1/credits",
}

HTTP_ERROR_HINTS = {
    401: "key 无效或未授权",
    402: "余额不足 / 未充值",
    403: "无该模型权限或被禁用",
    404: "模型不存在或端点路径不对",
    429: "限流或配额耗尽",
}


def _walk_find(obj, keyword, depth=0):
    """递归找值里带关键字（如 balance）的数字/字符串字段。"""
    found = []
    if depth > 6:
        return found
    if isinstance(obj, dict):
        for k, v in obj.items():
            if "balance" in k.lower() or "credit" in k.lower():
                if isinstance(v, (int, float, str)) and not isinstance(v, bool):
                    found.append((k, v))
            found.extend(_walk_find(v, keyword, depth + 1))
    elif isinstance(obj, list):
        for it in obj:
            found.extend(_walk_find(it, keyword, depth + 1))
    return found


def probe_balance(base_url, api_key, timeout=10):
    """尽力查询余额；查不到不报错，返回 retrieved=False。"""
    host = urllib.parse.urlparse(base_url).netloc
    url = BALANCE_URLS.get(host)
    if not url:
        return {"retrieved": False, "reason": "该供应商无已知余额端点，跳过"}
    req = urllib.request.Request(url, headers={"Authorization": "Bearer " + api_key,
                                               "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        return {"retrieved": False, "reason": f"余额端点 HTTP {e.code}"}
    except Exception as e:  # noqa: BLE001
        return {"retrieved": False, "reason": f"{type(e).__name__}: {e}"}
    fields = _walk_find(payload, "balance")
    currency = payload.get("currency") if isinstance(payload, dict) else None
    if isinstance(payload, dict) and isinstance(payload.get("data"), dict):
        currency = payload["data"].get("currency") or currency
    return {"retrieved": bool(fields), "fields": fields, "currency": currency}


def smoke_test(base_url, api_key, model, anthropic_style=False, timeout=30):
    """对目标模型发一次最小真实调用（max_tokens=1），验证连通+鉴权+余额+模型可用。"""
    b = base_url.rstrip("/")
    if anthropic_style:
        url = b + "/v1/messages"
        body = {"model": model, "max_tokens": 1, "messages": [{"role": "user", "content": "hi"}]}
        header_sets = [
            ("bearer", {"Authorization": "Bearer " + api_key}),
            ("x-api-key", {"x-api-key": api_key, "anthropic-version": "2023-06-01"}),
        ]
    else:
        url = (b if b.endswith("/v1") else b + "/v1") + "/chat/completions"
        body = {"model": model, "max_tokens": 1, "messages": [{"role": "user", "content": "hi"}]}
        header_sets = [("bearer", {"Authorization": "Bearer " + api_key})]

    last_err = None
    for style, headers in header_sets:
        req = urllib.request.Request(
            url, data=json.dumps(body).encode("utf-8"),
            headers={"Content-Type": "application/json", "Accept": "application/json", **headers},
            method="POST")
        t0 = time.monotonic()
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
            latency_ms = int((time.monotonic() - t0) * 1000)
            return {"ok": True, "url": url, "auth": style, "latency_ms": latency_ms,
                    "reply": (payload.get("choices", [{}])[0].get("message", {}).get("content")
                              if not anthropic_style
                              else "".join(c.get("text", "") for c in payload.get("content", [])))}
        except urllib.error.HTTPError as e:
            detail = ""
            try:
                detail = e.read().decode("utf-8")[:300]
            except Exception:  # noqa: BLE001
                pass
            last_err = {"ok": False, "url": url, "auth": style,
                        "status": e.code, "hint": HTTP_ERROR_HINTS.get(e.code, "未知错误"),
                        "detail": detail}
            low = detail.lower()
            if "余额不足" in detail or "insufficient balance" in low or "insufficient_quota" in low:
                last_err["hint"] = "余额不足 / 无可用资源包"
        except Exception as e:  # noqa: BLE001
            last_err = {"ok": False, "url": url, "auth": style,
                        "status": None, "hint": f"{type(e).__name__}: {e}", "detail": ""}
    return last_err


def cmd_check(args):
    reg = load_registry()
    p = reg.get("providers", {}).get(args.id)
    if not p:
        emit({"error": f"未找到供应商 {args.id}"}, args.json)
        sys.exit(1)
    model = args.model or p.get("default_model") or (p.get("models") or [None])[0]
    result = {"id": args.id, "model": model, "target": args.target}

    # ① 连通性：GET /v1/models
    try:
        models, used_url, used_auth = fetch_models(p["base_url"], p["api_key"], timeout=10)
        result["connectivity"] = {"ok": True, "url": used_url, "auth": used_auth,
                                  "models_count": len(models)}
    except RuntimeError as e:
        result["connectivity"] = {"ok": False, "error": str(e)}
        emit(result, args.json)
        sys.exit(2)

    # ② 余额（尽力而为）
    result["balance"] = probe_balance(p["base_url"], p["api_key"])

    # ③ 目标模型最小真实调用
    if model:
        if args.target == "claude":
            style_url = p.get("claude_base_url") or p["base_url"]
            anthropic_style = "/anthropic" in style_url or args.id == "anthropic"
        else:
            style_url = p.get("codex_base_url") or p["base_url"]
            anthropic_style = False
        result["model_test"] = smoke_test(style_url, p["api_key"], model,
                                          anthropic_style=anthropic_style)
    else:
        result["model_test"] = {"ok": False, "hint": "无可用模型名，先 set-models 或 --model 指定"}

    emit(result, args.json)
    sys.exit(0 if result["model_test"].get("ok") else 1)



def detect_status(reg):
    status = {}
    providers = reg.get("providers", {})
    # claude
    try:
        with open(CLAUDE_SETTINGS, "r", encoding="utf-8") as f:
            env = (json.load(f) or {}).get("env", {}) or {}
        cur_base = env.get("ANTHROPIC_BASE_URL", "")
        cur_key = env.get("ANTHROPIC_AUTH_TOKEN") or env.get("ANTHROPIC_API_KEY", "")
        matched = None
        for pid, p in providers.items():
            b = p.get("claude_base_url") or p["base_url"]
            if b == cur_base and p["api_key"] == cur_key:
                matched = pid
                break
        status["claude"] = {"matched_provider": matched, "base_url": cur_base,
                            "key": mask_key(cur_key), "model": env.get("ANTHROPIC_MODEL")}
    except FileNotFoundError:
        status["claude"] = {"error": "settings.json 不存在"}
    # codex
    try:
        with open(CODEX_CONFIG, "r", encoding="utf-8") as f:
            text = f.read()
        m = re.search(r"^model_provider\s*=\s*[\"\']([^\"\']+)[\"\']", text, re.M)
        m2 = re.search(r"^model\s*=\s*[\"\']([^\"\']+)[\"\']", text, re.M)
        pid = m.group(1) if m else None
        matched = pid if pid in providers else None
        status["codex"] = {"matched_provider": matched, "provider_id": pid,
                           "model": m2.group(1) if m2 else None}
    except FileNotFoundError:
        status["codex"] = {"error": "config.toml 不存在"}
    return status


# ---------------------------------------------------------------- output

def emit(data, as_json):
    if as_json:
        print(json.dumps(data, ensure_ascii=False, indent=2))
    else:
        if isinstance(data, dict):
            for k, v in data.items():
                if isinstance(v, (list, dict)):
                    print(f"{k}:")
                    print(json.dumps(v, ensure_ascii=False, indent=2))
                else:
                    print(f"{k}: {v}")
        else:
            print(data)


# ---------------------------------------------------------------- commands

def prompt_key_interactively():
    """密钥录入本地化：仅允许用户在本机终端隐藏输入，密钥不经过对话。

    Agent 通过 Bash 工具调用时 stdin 非交互终端，直接退出并引导用户自行运行。
    """
    if not sys.stdin.isatty():
        emit({"error": "缺少 --api-key 且当前非交互终端。为避免密钥经过对话，"
                       "请让用户在本机终端直接运行本命令，按提示输入密钥（输入不回显）。"}, True)
        sys.exit(3)
    try:
        key = getpass.getpass("请输入 API Key（输入不回显）: ").strip()
    except (EOFError, KeyboardInterrupt):
        print()
        sys.exit(3)
    if not key:
        emit({"error": "未输入 API Key，已取消"}, True)
        sys.exit(3)
    return key


def cmd_add(args):
    preset = PRESETS.get(args.preset) if args.preset else None
    if args.preset and not preset:
        emit({"error": f"未知预设 {args.preset}，可用值见 presets 子命令"}, args.json)
        sys.exit(1)
    if not args.base_url and preset:
        args.base_url = preset["base_url"]
    if not args.name and preset:
        args.name = preset["name"]
    if not args.api_key and preset and preset.get("default_key"):
        args.api_key = preset["default_key"]
    if not args.name or not args.base_url:
        emit({"error": "必须提供 --name/--base-url（或用 --preset 简化）"}, args.json)
        sys.exit(1)
    if not args.api_key:
        args.api_key = prompt_key_interactively()
    reg = load_registry()
    pid = sanitize_id(args.id or args.preset or args.name)
    providers = reg.setdefault("providers", {})
    if preset and not args.claude_base_url and preset.get("claude_base_url"):
        args.claude_base_url = preset["claude_base_url"]
    if preset and not args.codex_base_url and preset.get("codex_base_url"):
        args.codex_base_url = preset["codex_base_url"]
    existed = pid in providers
    p = providers.get(pid, {})
    p.update({
        "id": pid,
        "name": args.name or p.get("name") or pid,
        "base_url": args.base_url.rstrip("/"),
        "api_key": args.api_key,
        "key_var": args.key_var,
        "wire_api": args.wire_api,
        "env_key": args.env_key,
        "updated_at": now_iso(),
    })
    p.setdefault("added_at", now_iso())
    if args.claude_base_url:
        p["claude_base_url"] = args.claude_base_url.rstrip("/")
    p.setdefault("claude_base_url", p["base_url"])
    if args.codex_base_url:
        p["codex_base_url"] = args.codex_base_url.rstrip("/")
    p.setdefault("codex_base_url", p["base_url"])
    p.setdefault("models", [])
    p.setdefault("default_model", None)
    providers[pid] = p

    fetch_result = None
    if not args.no_fetch:
        try:
            models, used_url, used_auth = fetch_models(p["base_url"], args.api_key)
            p["models"] = models
            p["auth_style"] = used_auth
            fetch_result = {"models": models, "url": used_url, "auth": used_auth,
                            "count": len(models)}
        except RuntimeError as e:
            fetch_result = {"error": str(e)}

    save_registry(reg)
    out = {"ok": True, "id": pid, "new": not existed, "fetch": fetch_result}
    emit(out, args.json)
    if fetch_result and fetch_result.get("error"):
        sys.exit(2)  # 提示 Agent: 档案已保存但拉模型失败，需人工提供模型清单


def cmd_presets(args):
    items = [{"key": k, "name": v["name"], "base_url": v["base_url"],
              "claude_base_url": v.get("claude_base_url"),
              "default_key": v.get("default_key")}
             for k, v in PRESETS.items()]
    emit({"presets": items}, args.json)


def cmd_list(args):
    reg = load_registry()
    providers = reg.get("providers", {})
    items = []
    for pid, p in providers.items():
        items.append({
            "id": pid, "name": p.get("name"),
            "base_url": p["base_url"],
            "key": mask_key(p["api_key"]),
            "key_var": p.get("key_var"),
            "wire_api": p.get("wire_api"),
            "models_count": len(p.get("models") or []),
            "default_model": p.get("default_model"),
            "active_claude": reg.get("active", {}).get("claude") == pid,
            "active_codex": reg.get("active", {}).get("codex") == pid,
        })
    emit({"providers": items, "status": detect_status(reg)}, args.json)


def cmd_show(args):
    reg = load_registry()
    p = reg.get("providers", {}).get(args.id)
    if not p:
        emit({"error": f"未找到供应商 {args.id}"}, args.json)
        sys.exit(1)
    q = dict(p)
    q["api_key_masked"] = mask_key(p["api_key"])
    emit(q, args.json)


def cmd_set_models(args):
    reg = load_registry()
    p = reg.get("providers", {}).get(args.id)
    if not p:
        emit({"error": f"未找到供应商 {args.id}"}, args.json)
        sys.exit(1)
    models = [m.strip() for m in args.models.replace("\n", ",").split(",") if m.strip()]
    if args.default and args.default not in models:
        models.insert(0, args.default)
    p["models"] = models
    p["default_model"] = args.default or (models[0] if models else None)
    p["updated_at"] = now_iso()
    save_registry(reg)
    emit({"ok": True, "id": args.id, "models": models,
          "default_model": p["default_model"]}, args.json)


def cmd_fetch_models(args):
    reg = load_registry()
    p = reg.get("providers", {}).get(args.id)
    if not p:
        emit({"error": f"未找到供应商 {args.id}"}, args.json)
        sys.exit(1)
    try:
        models, used_url, used_auth = fetch_models(p["base_url"], p["api_key"])
        p["models"] = models
        p["auth_style"] = used_auth
        save_registry(reg)
        emit({"ok": True, "models": models, "url": used_url, "auth": used_auth}, args.json)
    except RuntimeError as e:
        emit({"error": str(e)}, args.json)
        sys.exit(2)


def cmd_apply(args):
    reg = load_registry()
    p = reg.get("providers", {}).get(args.id)
    if not p:
        emit({"error": f"未找到供应商 {args.id}"}, args.json)
        sys.exit(1)
    plan = apply_claude(reg, p, args) if args.target == "claude" else apply_codex(reg, p, args)
    if not args.dry_run:
        reg.setdefault("active", {})[args.target] = args.id
        save_registry(reg)
    plan["active_now"] = reg.get("active", {})
    emit(plan, args.json)


def cmd_status(args):
    reg = load_registry()
    emit(detect_status(reg), args.json)


def cmd_remove(args):
    reg = load_registry()
    if args.id not in reg.get("providers", {}):
        emit({"error": f"未找到供应商 {args.id}"}, args.json)
        sys.exit(1)
    del reg["providers"][args.id]
    for t in ("claude", "codex"):
        if reg.get("active", {}).get(t) == args.id:
            reg["active"].pop(t, None)
    save_registry(reg)
    emit({"ok": True, "removed": args.id}, args.json)


def main():
    ap = argparse.ArgumentParser(description="AI 供应商配置切换器")
    sub = ap.add_subparsers(dest="cmd", required=True)

    def add_common_target(sp):
        pass

    sp = sub.add_parser("add")
    sp.add_argument("--preset", help="内置供应商预设 key（见 presets 子命令），自动填 base_url/名称/入口")
    sp.add_argument("--name", help="供应商显示名（用 --preset 时可省略）")
    sp.add_argument("--base-url", help="API base URL（用 --preset 时可省略，用于拉模型清单）")
    sp.add_argument("--api-key", help="API key。省略时在本机终端隐藏输入（不回显）；"
                                      "建议用户不在命令行明文传入，避免密钥进入 shell 历史与对话")
    sp.add_argument("--id", help="自定义档案 id（默认由 name 生成）")
    sp.add_argument("--claude-base-url", help="Claude Code 用的 base URL（默认同 base-url）")
    sp.add_argument("--codex-base-url", help="Codex 用的 base URL（默认同 base-url）")
    sp.add_argument("--key-var", choices=["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY"],
                    default="ANTHROPIC_AUTH_TOKEN",
                    help="Claude Code 写入哪个环境变量（默认 AUTH_TOKEN，第三方网关更稳）")
    sp.add_argument("--wire-api", choices=["responses", "chat"], default="responses",
                    help="Codex wire API")
    sp.add_argument("--env-key", help="Codex 备用：从环境变量读 key 的变量名")
    sp.add_argument("--no-fetch", action="store_true", help="不自动拉取模型清单")
    sp.add_argument("--json", action="store_true", default=True)
    sp.set_defaults(func=cmd_add)

    sp = sub.add_parser("presets")
    sp.add_argument("--json", action="store_true", default=True)
    sp.set_defaults(func=cmd_presets)

    sp = sub.add_parser("list")
    sp.add_argument("--json", action="store_true", default=True)
    sp.set_defaults(func=cmd_list)

    sp = sub.add_parser("show")
    sp.add_argument("id")
    sp.add_argument("--json", action="store_true", default=True)
    sp.set_defaults(func=cmd_show)

    sp = sub.add_parser("set-models")
    sp.add_argument("id")
    sp.add_argument("--models", required=True, help="逗号分隔的模型清单")
    sp.add_argument("--default", help="默认模型")
    sp.add_argument("--json", action="store_true", default=True)
    sp.set_defaults(func=cmd_set_models)

    sp = sub.add_parser("fetch-models")
    sp.add_argument("id")
    sp.add_argument("--json", action="store_true", default=True)
    sp.set_defaults(func=cmd_fetch_models)

    sp = sub.add_parser("apply")
    sp.add_argument("target", choices=["claude", "codex"], help="写入哪个工具的配置")
    sp.add_argument("id")
    sp.add_argument("--model", help="覆盖默认模型")
    sp.add_argument("--dry-run", action="store_true", help="只预览将要做的修改，不写文件")
    sp.add_argument("--json", action="store_true", default=True)
    sp.add_argument("--provider-id", help="写入 Codex 时使用的 [model_providers.<id>] 名")
    sp.add_argument("--wire-api", choices=["responses", "chat"], default=None)
    for t in TIERS:
        sp.add_argument(f"--{t}", help=f"claude {t} 档位模型")
    sp.add_argument("--small-fast", help="claude ANTHROPIC_SMALL_FAST_MODEL")
    sp.set_defaults(func=cmd_apply)

    sp = sub.add_parser("check")
    sp.add_argument("id")
    sp.add_argument("--model", help="要验证的模型（默认取档案默认模型）")
    sp.add_argument("--target", choices=["claude", "codex"], default="claude",
                    help="决定用哪个入口做真实调用测试（claude=anthropic 风格入口）")
    sp.add_argument("--json", action="store_true", default=True)
    sp.set_defaults(func=cmd_check)

    sp = sub.add_parser("status")
    sp.add_argument("--json", action="store_true", default=True)
    sp.set_defaults(func=cmd_status)

    sp = sub.add_parser("remove")
    sp.add_argument("id")
    sp.add_argument("--json", action="store_true", default=True)
    sp.set_defaults(func=cmd_remove)

    args = ap.parse_args()
    try:
        args.func(args)
    except RuntimeError as e:
        emit({"error": str(e)}, True)
        sys.exit(1)


if __name__ == "__main__":
    main()
