"""
fingerprint.py
对目标 URL / 域名 / IP 做被动指纹识别：HTTP 响应头、页面特征、常见路径探测。
输出标准化组件列表：[{name, version, source}]
"""
import re
import json
import socket
import requests
from urllib.parse import urlparse

requests.packages.urllib3.disable_warnings()

# 常见组件指纹：(正则, 组件名, 版本组号)
HEADER_RULES = [
    (r"Server:\s*nginx/([\d.]+)", "nginx", 1),
    (r"Server:\s*Apache/([\d.]+)", "Apache HTTP Server", 1),
    (r"Server:\s*Microsoft-IIS/([\d.]+)", "Microsoft IIS", 1),
    (r"Server:\s*openresty/([\d.]+)", "OpenResty", 1),
    (r"X-Powered-By:\s*PHP/([\d.]+)", "PHP", 1),
    (r"X-Powered-By:\s*Express", "Express", None),
    (r"X-Powered-By:\s*ASP\.NET", "ASP.NET", None),
    (r"X-Powered-By:\s*Next\.js", "Next.js", None),
    (r"X-Powered-By:\s*Django", "Django", None),
    (r"X-AspNet-Version:\s*([\d.]+)", "ASP.NET", 1),
]

BODY_RULES = [
    (r"wp-content/(?:themes|plugins)/([\w-]+)", "WordPress plugin/theme", 1),
    (r"name=\"generator\" content=\"WordPress\s*([\d.]+)", "WordPress", 1),
    (r"Drupal\s*([\d.]+)", "Drupal", 1),
    (r"Joomla!\s*([\d.]+)", "Joomla", 1),
    (r"Magento/([\d.]+)", "Magento", 1),
    (r"X-CSRF-TOKEN", "Generic CSRF token", None),
    (r"laravel_session", "Laravel", None),
    (r"csrf-token.*laravel", "Laravel", None),
    (r"__NEXT_DATA__", "Next.js", None),
    (r"window\.__NUXT__", "Nuxt.js", None),
    (r"vue", "Vue.js", None),
    (r"react", "React", None),
    (r"element-ui|ant-design", "UI Framework", None),
]

# 常见探测路径，命中即认为存在该组件
PROBE_PATHS = [
    ("/wp-login.php", "WordPress", None),
    ("/wp-admin/", "WordPress", None),
    ("/administrator/", "Joomla", None),
    ("/user/login", "Drupal", None),
    ("/actuator/health", "Spring Boot Actuator", None),
    ("/api/swagger.json", "Swagger/OpenAPI", None),
    ("/swagger-ui/", "Swagger UI", None),
    ("/robots.txt", "robots.txt", None),
    ("/favicon.ico", "favicon", None),
]


def _normalize_target(target: str) -> str:
    if target.startswith("http://") or target.startswith("https://"):
        return target
    # 纯 IP 或域名，默认 http，后续自动跟随跳转
    return f"http://{target}"


def _resolve_ip(target: str) -> str | None:
    host = urlparse(_normalize_target(target)).hostname or target
    try:
        return socket.gethostbyname(host)
    except Exception:
        return None


def fingerprint(target: str, timeout: int = 10) -> dict:
    url = _normalize_target(target)
    components = []
    seen = set()

    def add(name, version=None, source=""):
        key = (name, version)
        if key in seen:
            return
        seen.add(key)
        components.append({"name": name, "version": version, "source": source})

    try:
        r = requests.get(url, timeout=timeout, verify=False, allow_redirects=True)
        headers = "\n".join(f"{k}: {v}" for k, v in r.headers.items())
        body = r.text[:200000]

        for pat, name, vg in HEADER_RULES:
            m = re.search(pat, headers, re.IGNORECASE)
            if m:
                add(name, m.group(1) if vg else None, "header")

        # Cookie 特征识别（Django 的语言 Cookie 等）
        cookie = r.headers.get("Set-Cookie", "")
        if re.search(r"django_language|csrftoken=|sessionid=", cookie, re.IGNORECASE):
            add("Django", None, "cookie")

        for pat, name, vg in BODY_RULES:
            m = re.search(pat, body, re.IGNORECASE)
            if m:
                add(name, m.group(1) if vg else None, "body")

        # Server 头兜底
        server = r.headers.get("Server", "")
        if server:
            add("Server header", server, "header")

        # 常见路径探测：只认 200 真实命中，排除 301/302 补斜杠跳转与统一 404 页
        parsed = urlparse(url)
        base = f"{parsed.scheme}://{parsed.netloc}"
        for path, name, _ in PROBE_PATHS:
            try:
                pr = requests.get(base + path, timeout=timeout, verify=False, allow_redirects=False)
                if pr.status_code == 200 and "text/html" not in pr.headers.get("Content-Type", ""):
                    add(name, None, f"probe:{path}")
                elif pr.status_code == 200 and path in ("/robots.txt", "/favicon.ico"):
                    add(name, None, f"probe:{path}")
            except Exception:
                continue
    except requests.RequestException as e:
        return {"target": target, "url": url, "ip": _resolve_ip(target),
                "components": [], "error": str(e)}

    return {
        "target": target,
        "url": url,
        "ip": _resolve_ip(target),
        "status_code": r.status_code,
        "components": components,
    }


if __name__ == "__main__":
    import sys
    print(json.dumps(fingerprint(sys.argv[1]), ensure_ascii=False, indent=2))
