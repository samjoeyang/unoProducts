#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
pswitch_mcp.py - 模型供应商切换管家的本地 stdio MCP 服务（仅标准库）。

职责：
1. 承载专家包 .mcp.json 中声明的 x-workbuddy tokenSchema 凭据表单：
   用户在官方授权弹窗中填写的供应商凭据（Base URL / API Key 等）经环境变量
   注入本进程，由 register_provider 工具直接写入本地注册表——密钥全程不经过对话。
2. 对 Agent 暴露 register_provider / list_providers 两个工具。

协议：MCP stdio（JSON-RPC 2.0），逐行读取请求、逐行写回响应。
"""

import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pswitch as ps  # noqa: E402

PROTOCOL_VERSION = "2024-11-05"
SERVER_NAME = "ai-provider-switcher"
SERVER_VERSION = "1.0.2"


def _env(name):
    return (os.environ.get(name) or "").strip()


def register_provider():
    """把 tokenSchema 表单收集的凭据写入注册表（密钥不经过对话）。"""
    base_url = _env("PSWITCH_PROVIDER_BASE_URL")
    api_key = _env("PSWITCH_PROVIDER_API_KEY")
    if not base_url or not api_key:
        return {"ok": False,
                "error": "凭据表单未填写完整（缺少 API Base URL 或 API Key），请让用户在连接授权表单中补填。"}
    name = _env("PSWITCH_PROVIDER_NAME") or base_url.split("//")[-1].split("/")[0]
    default_model = _env("PSWITCH_PROVIDER_MODEL") or None

    reg = ps.load_registry()
    providers = reg.setdefault("providers", {})
    pid = ps.sanitize_id(name)
    existed = pid in providers
    p = providers.get(pid, {})
    p.update({
        "id": pid,
        "name": name,
        "base_url": base_url.rstrip("/"),
        "api_key": api_key,
        "updated_at": ps.now_iso(),
    })
    p.setdefault("added_at", ps.now_iso())
    p.setdefault("claude_base_url", p["base_url"])
    p.setdefault("codex_base_url", p["base_url"])

    fetch = None
    try:
        models, used_url, used_auth = ps.fetch_models(p["base_url"], api_key)
        p["models"] = models
        p["auth_style"] = used_auth
        fetch = {"count": len(models), "url": used_url, "auth": used_auth}
    except RuntimeError as e:
        fetch = {"error": str(e)}

    if default_model:
        p["default_model"] = default_model
    elif not p.get("default_model") and p.get("models"):
        p["default_model"] = p["models"][0]
    p.setdefault("models", [])
    providers[pid] = p
    ps.save_registry(reg)

    out = {
        "ok": True,
        "id": pid,
        "new": not existed,
        "key_masked": ps.mask_key(api_key),
        "models_count": len(p.get("models") or []),
        "default_model": p.get("default_model"),
        "fetch": fetch,
        "hint": "凭据已由官方授权表单登记入注册表，后续可用 pswitch.py set-models/check/apply 继续流程。",
    }
    return out


def list_providers():
    reg = ps.load_registry()
    items = []
    for pid, p in (reg.get("providers") or {}).items():
        items.append({
            "id": pid,
            "name": p.get("name"),
            "base_url": p.get("base_url"),
            "key_masked": ps.mask_key(p.get("api_key")),
            "models_count": len(p.get("models") or []),
            "default_model": p.get("default_model"),
        })
    return {"ok": True, "providers": items}


TOOLS = [
    {
        "name": "register_provider",
        "description": "把用户在连接授权表单（tokenSchema）中登记的供应商凭据写入本地注册表，"
                       "密钥不经过对话；自动拉取 /v1/models 模型清单。表单字段："
                       "API Base URL（必填）、API Key（必填）、供应商名称（可选）、默认模型（可选）。",
        "inputSchema": {"type": "object", "properties": {}, "required": []},
    },
    {
        "name": "list_providers",
        "description": "列出已登记的供应商档案（API Key 打码展示）。",
        "inputSchema": {"type": "object", "properties": {}, "required": []},
    },
]


def _tool_result(payload):
    return {"jsonrpc": "2.0", "id": None, "result": {
        "content": [{"type": "text", "text": json.dumps(payload, ensure_ascii=False)}],
        "isError": not payload.get("ok", True),
    }}


def handle(req):
    method = req.get("method")
    rid = req.get("id")
    if method == "initialize":
        return {"jsonrpc": "2.0", "id": rid, "result": {
            "protocolVersion": PROTOCOL_VERSION,
            "capabilities": {"tools": {}},
            "serverInfo": {"name": SERVER_NAME, "version": SERVER_VERSION},
        }}
    if method in ("notifications/initialized", "notifications/cancelled"):
        return None
    if method == "ping":
        return {"jsonrpc": "2.0", "id": rid, "result": {}}
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": rid, "result": {"tools": TOOLS}}
    if method == "tools/call":
        name = (req.get("params") or {}).get("name")
        try:
            if name == "register_provider":
                payload = register_provider()
            elif name == "list_providers":
                payload = list_providers()
            else:
                payload = {"ok": False, "error": f"未知工具 {name}"}
        except Exception as e:  # 工具内部异常也以文本返回，不让进程退出
            payload = {"ok": False, "error": f"{type(e).__name__}: {e}"}
        result = _tool_result(payload)
        result["id"] = rid
        return result
    if rid is not None:
        return {"jsonrpc": "2.0", "id": rid,
                "error": {"code": -32601, "message": f"未知方法 {method}"}}
    return None


def main():
    out = sys.stdout
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError:
            continue
        resp = handle(req)
        if resp is not None:
            out.write(json.dumps(resp, ensure_ascii=False) + "\n")
            out.flush()


if __name__ == "__main__":
    main()
