"""
config_check.py — 自研 HTTP 服务器配置风险检测（非侵入式）

仅通过 HTTP 响应外显特征判断，无法远程读取 Nginx/Apache 本机配置文件。
检测项：
  - 安全响应头缺失（X-Frame-Options / X-Content-Type-Options / CSP /
    Referrer-Policy / Strict-Transport-Security）
  - Server 头泄露版本号
  - X-Powered-By 泄露技术栈
  - Cookie 缺少 Secure / HttpOnly
  - CORS 风险：Allow-Origin:* 同时允许 Credentials
  - TRACE 方法可能启用

返回结构化 dict，供 report.py 渲染。
"""
import re
import requests
from urllib.parse import urlparse

# 安全头：(头名, 等级, 缺失说明)
REQUIRED_SECURITY_HEADERS = [
    ("X-Frame-Options", "MEDIUM", "缺少防点击劫持头 X-Frame-Options"),
    ("X-Content-Type-Options", "LOW", "缺少 X-Content-Type-Options（MIME 嗅探风险，建议 nosniff）"),
    ("Content-Security-Policy", "MEDIUM", "缺少 CSP 策略，XSS 缓解面收窄"),
    ("Referrer-Policy", "LOW", "缺少 Referrer-Policy，引荐来源可能泄露"),
    ("Strict-Transport-Security", "MEDIUM", "缺少 HSTS，无法强制 HTTPS（HTTPS 启用后应加）"),
]

# 等级排序，用于整体定级
_LEVEL_RANK = {"CRITICAL": 4, "HIGH": 3, "MEDIUM": 2, "LOW": 1}


def _candidate_urls(target: str) -> list:
    """返回待尝试的 URL 候选：显式协议直接用；否则先 https 后 http。"""
    if target.startswith("http://") or target.startswith("https://"):
        return [target]
    return [f"https://{target}", f"http://{target}"]


def check_http_config(target: str, timeout: int = 10) -> dict:
    """对目标首页做配置风险检测。返回结构化结果。"""
    result = {
        "target": target,
        "reachable": False,
        "status_code": None,
        "headers": {},
        "cookies": [],
        "risks": [],
    }

    last_err = None
    resp = None
    for url in _candidate_urls(target):
        try:
            resp = requests.get(
                url, timeout=timeout, allow_redirects=True,
                headers={"User-Agent": "vuln-scan-config-check/1.0 (authorized)"},
            )
            result["target"] = url
            break
        except requests.RequestException as e:
            last_err = e
            continue

    if resp is None:
        result["risks"].append({
            "risk": "request_failed",
            "level": "HIGH",
            "msg": f"首页请求失败（http/https 均不可达）：{last_err}",
        })
        return result

    result["reachable"] = True
    result["status_code"] = resp.status_code
    result["headers"] = dict(resp.headers)
    result["cookies"] = [
        {
            "name": c.name,
            "secure": c.secure,
            "httponly": bool(c._rest.get("httponly")) if hasattr(c, "_rest") else False,
        }
        for c in resp.cookies
    ]

    h = {k.lower(): v for k, v in resp.headers.items()}
    actual_url = result["target"]

    # 1. 安全头缺失
    for name, level, msg in REQUIRED_SECURITY_HEADERS:
        if name.lower() not in h:
            result["risks"].append({"risk": "missing_header", "level": level, "msg": msg})

    # 2. Server 头泄露版本
    server = h.get("server", "")
    if server and re.search(r"\d", server):
        result["risks"].append({
            "risk": "server_version_leak",
            "level": "LOW",
            "msg": f"Server 头泄露版本信息：{server}",
        })

    # 3. X-Powered-By 泄露
    xpb = h.get("x-powered-by")
    if xpb:
        result["risks"].append({
            "risk": "tech_leak",
            "level": "LOW",
            "msg": f"X-Powered-By 泄露技术栈：{xpb}",
        })

    # 4. Cookie 安全属性
    scheme = urlparse(actual_url).scheme
    for ck in result["cookies"]:
        if scheme == "https" and not ck["secure"]:
            result["risks"].append({
                "risk": "cookie_insecure",
                "level": "MEDIUM",
                "msg": f"Cookie {ck['name']} 在 HTTPS 下未设置 Secure",
            })
        if not ck["httponly"]:
            result["risks"].append({
                "risk": "cookie_no_httponly",
                "level": "LOW",
                "msg": f"Cookie {ck['name']} 未设置 HttpOnly（可被 XSS 读取）",
            })

    # 5. CORS 风险：Allow-Origin:* 且允许 Credentials
    acao = h.get("access-control-allow-origin", "")
    acac = h.get("access-control-allow-credentials", "")
    if acao.strip() == "*" and acac.strip().lower() == "true":
        result["risks"].append({
            "risk": "cors_misconfig",
            "level": "HIGH",
            "msg": "CORS 配置风险：Access-Control-Allow-Origin:* 同时允许 Credentials",
        })

    # 6. TRACE 方法可能启用
    try:
        tr = requests.request("TRACE", actual_url, timeout=timeout, allow_redirects=False)
        if tr.status_code == 200 and "TRACE" in tr.text.upper():
            result["risks"].append({
                "risk": "trace_enabled",
                "level": "MEDIUM",
                "msg": "HTTP TRACE 方法可能启用（可导致跨站追踪）",
            })
    except requests.RequestException:
        pass

    return result


def overall_level(config_result: dict) -> str:
    """根据风险列表取最高等级作为整体配置风险等级。"""
    best = "NONE"
    for r in config_result.get("risks", []):
        if _LEVEL_RANK.get(r["level"], 0) > _LEVEL_RANK.get(best, 0):
            best = r["level"]
    return best


if __name__ == "__main__":
    import json
    import sys
    target = sys.argv[1]
    res = check_http_config(target)
    res["overall"] = overall_level(res)
    print(json.dumps(res, ensure_ascii=False, indent=2))
