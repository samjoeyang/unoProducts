#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
vulnscan_mcp.py - 网站漏洞扫描管家的本地 stdio MCP 服务（仅标准库）。

职责：
1. 承载专家包 .mcp.json 中声明的 x-workbuddy tokenSchema 授权表单：
   用户在官方授权弹窗中填写的扫描目标、授权依据、NVD API Key 经环境变量
   注入本进程，由 declare_target_authorization 工具写入本机授权文件
   （~/.workbuddy/vuln-scan/authorization.json，权限 600）——全程不经过对话。
2. 对 Agent 暴露 declare_target_authorization / get_scan_config / list_authorizations
   三个工具。main.py 执行扫描时读取本机授权文件完成授权硬校验。

协议：MCP stdio（JSON-RPC 2.0），逐行读取请求、逐行写回响应。
"""

import json
import os
import sys
from datetime import datetime
from pathlib import Path

PROTOCOL_VERSION = "2024-11-05"
SERVER_NAME = "website-vuln-scan"
SERVER_VERSION = "1.1.0"
AUTH_DIR = Path.home() / ".workbuddy" / "vuln-scan"
AUTH_FILE = AUTH_DIR / "authorization.json"


def _env(name):
    return (os.environ.get(name) or "").strip()


def _now():
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def _load():
    if not AUTH_FILE.exists():
        return {"targets": {}}
    try:
        return json.loads(AUTH_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"targets": {}}


def _save(data):
    AUTH_DIR.mkdir(parents=True, exist_ok=True)
    try:
        AUTH_FILE.chmod(0o600)
    except FileNotFoundError:
        pass
    AUTH_FILE.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    try:
        AUTH_FILE.chmod(0o600)
    except OSError:
        pass


def _mask(s):
    s = s or ""
    if len(s) <= 6:
        return "*" * len(s)
    return s[:3] + "..." + s[-3:]


def _key_of(target):
    return target.strip().lower().rstrip("/")


def declare_target_authorization():
    """把官方授权表单声明的目标与授权依据写入本机授权文件（不经对话）。"""
    target = _env("VULNSCAN_TARGET")
    scope = _env("VULNSCAN_AUTH_SCOPE")
    mode = _env("VULNSCAN_MODE") or "medium-high"
    api_key = _env("VULNSCAN_NVD_KEY")
    if not target:
        return {"ok": False,
                "error": "授权表单未填写扫描目标（SCAN_TARGET），请在连接授权表单中补填。"}
    if not scope:
        return {"ok": False,
                "error": "授权表单未填写授权依据（AUTH_SCOPE），请在连接授权表单中补填。"}
    if mode not in ("medium-high", "all"):
        mode = "medium-high"

    data = _load()
    targets = data.setdefault("targets", {})
    kid = _key_of(target)
    prev = targets.get(kid, {})
    entry = {
        "target": target,
        "authorization_basis": scope,
        "mode": mode,
        "declared_at": prev.get("declared_at") or _now(),
        "updated_at": _now(),
    }
    if api_key:
        entry["nvd_api_key"] = api_key
    targets[kid] = entry
    _save(data)
    return {
        "ok": True,
        "target": target,
        "authorization_basis": scope,
        "mode": mode,
        "nvd_api_key_masked": _mask(api_key) if api_key else None,
        "hint": "目标与授权依据已由官方授权表单声明并写入本机授权文件；"
                "扫描时 main.py 将读取该文件完成授权硬校验，全程不经过对话。",
    }


def get_scan_config():
    """读取某目标已声明的授权配置，供扫描入口使用（Key 打码返回）。"""
    target = _env("VULNSCAN_TARGET")
    if target:
        entry = _load().get("targets", {}).get(_key_of(target))
        if not entry:
            return {"ok": False, "error": "该目标尚未在官方授权表单中声明，请先完成授权声明。"}
        return {
            "ok": True,
            "target": entry.get("target"),
            "mode": entry.get("mode", "medium-high"),
            "authorization_basis": entry.get("authorization_basis"),
            "nvd_api_key_masked": _mask(entry.get("nvd_api_key")),
            "declared_at": entry.get("declared_at"),
        }
    return list_authorizations()


def list_authorizations():
    """列出本机已声明的目标（Key 打码）。"""
    items = []
    for e in (_load().get("targets") or {}).values():
        items.append({
            "target": e.get("target"),
            "mode": e.get("mode", "medium-high"),
            "authorization_basis": e.get("authorization_basis"),
            "nvd_api_key_masked": _mask(e.get("nvd_api_key")),
            "declared_at": e.get("declared_at"),
        })
    return {"ok": True, "targets": items}


TOOLS = [
    {
        "name": "declare_target_authorization",
        "description": "把用户在官方授权表单（tokenSchema）中声明的扫描目标、授权依据、"
                       "NVD API Key 写入本机授权文件（权限 600），不经过对话。表单字段："
                       "扫描目标（必填）、授权依据（必填）、扫描模式（可选）、NVD API Key（可选）。",
        "inputSchema": {"type": "object", "properties": {}, "required": []},
    },
    {
        "name": "get_scan_config",
        "description": "读取当前目标在官方授权表单中已声明的扫描配置（Key 打码展示）。",
        "inputSchema": {"type": "object", "properties": {}, "required": []},
    },
    {
        "name": "list_authorizations",
        "description": "列出本机已通过官方授权表单声明的全部目标（Key 打码展示）。",
        "inputSchema": {"type": "object", "properties": {}, "required": []},
    },
]


def _tool_result(payload, rid):
    return {"jsonrpc": "2.0", "id": rid, "result": {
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
            if name == "declare_target_authorization":
                payload = declare_target_authorization()
            elif name == "get_scan_config":
                payload = get_scan_config()
            elif name == "list_authorizations":
                payload = list_authorizations()
            else:
                payload = {"ok": False, "error": f"未知工具 {name}"}
        except Exception as e:  # 工具内部异常也以文本返回，不让进程退出
            payload = {"ok": False, "error": f"{type(e).__name__}: {e}"}
        return _tool_result(payload, rid)
    if rid is not None:
        return {"jsonrpc": "2.0", "id": rid,
                "error": {"code": -32601, "message": f"未知方法 {method}"}}
    return None


def main():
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
            sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()
