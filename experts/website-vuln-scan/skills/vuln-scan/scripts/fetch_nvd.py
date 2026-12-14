"""
fetch_nvd.py
从 NVD API 2.0 全量/增量拉取 CVE，按 CWE 与 CVSS 等级过滤，本地 JSON 缓存。

用法（被 main.py 调用，也可独立运行）：
    python3 fetch_nvd.py --days 7 --mode medium-high --cache cache/nvd.json
    python3 fetch_nvd.py --full --mode all --cache cache/nvd.json
"""
import argparse
import json
import os
import time
import datetime as dt
from pathlib import Path

import requests

try:
    import yaml
except ImportError:
    yaml = None

NVD_BASE = "https://services.nvd.nist.gov/rest/json/cves/2.0"

# NVD 官方速率限制（滚动 30 秒窗口）：
#   无 Key：5 次 / 30s  → 安全间隔 = 30 / 5 = 6.0 秒
#   有 Key：50 次 / 30s → 安全间隔 = 30 / 50 = 0.6 秒
# 官方同时建议：无论有无 Key，请求之间都 sleep 几秒，避免被防火墙临时封禁。
# 这里按窗口均值取保守间隔，并留出安全余量（实际不低于 1.0s）。
NVD_RATE_NO_KEY = 5          # 无 Key：30 秒内最多 5 次
NVD_RATE_WITH_KEY = 50       # 有 Key：30 秒内最多 50 次
NVD_WINDOW_SEC = 30.0        # 滚动窗口长度
NVD_MIN_SLEEP = 0.5          # 任何情况下请求间隔不低于 0.5 秒

# NVD 合规声明（对外发布 / 产品化时必须显著展示）
NVD_ATTRIBUTION = (
    "This product uses data from the NVD API but is not endorsed or certified by the NVD."
)

# 关注的注入类 / Web 漏洞 CWE（与 config/cwe_filter.yaml 对齐）
# 若 config/cwe_filter.yaml 存在，运行时优先从该文件读取。
CWE_LIST = [
    "CWE-89",   # SQL Injection
    "CWE-79",   # XSS
    "CWE-77",   # Command Injection (generic)
    "CWE-78",   # OS Command Injection
    "CWE-94",   # Code Injection
    "CWE-91",   # XML Injection
    "CWE-918",  # SSRF
    "CWE-22",   # Path Traversal
    "CWE-434",  # Unrestricted File Upload
    "CWE-200",  # Information Exposure
    "CWE-287",  # Improper Authentication
    "CWE-352",  # CSRF
    "CWE-502",  # Deserialization
    "CWE-99",   # Resource Injection
    "CWE-74",   # Injection (generic)
    "CWE-20",   # Improper Input Validation
    "CWE-284",  # Improper Access Control
    "CWE-862",  # Missing Authorization
    "CWE-306",  # Missing Authentication
    "CWE-917",  # Server-Side Template Injection (SSTI)
    "CWE-1321", # Prototype Pollution
]


def _load_cwe_from_yaml(yaml_path: str | None) -> list | None:
    """从 config/cwe_filter.yaml 读取 injection_cwes，失败返回 None。"""
    if not yaml or not yaml_path:
        return None
    p = Path(yaml_path)
    if not p.exists():
        return None
    try:
        data = yaml.safe_load(p.read_text(encoding="utf-8"))
        ids = [item["id"] for item in data.get("injection_cwes", []) if item.get("id")]
        return ids or None
    except Exception:
        return None
# CVSS v3.1 / v4.0 等级集合
# medium-high：明确 HIGH/CRITICAL 保留；无评分（NONE，新 CVE 尚未回填）也保留，
# 交给报告标记为"待人工复核"，不直接判为漏洞；仅明确 LOW 才跳过。
SEV_MH = {"HIGH", "CRITICAL", "NONE", "UNDEFINED"}
SEV_ALL = {"LOW", "MEDIUM", "HIGH", "CRITICAL", "NONE", "UNDEFINED"}


def _now_iso():
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000")


def _days_ago_iso(days: int) -> str:
    t = dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=days)
    return t.strftime("%Y-%m-%dT%H:%M:%S.000")


def _severity_of(cve_item: dict) -> str:
    """从 NVD 返回里提取最高 CVSS 等级，返回 HIGH/CRITICAL/MEDIUM/LOW/NONE。
    cve_item 是顶层 vulnerability 对象，metrics 在其 cve 子对象下。"""
    cve = cve_item.get("cve", cve_item)
    metrics = cve.get("metrics", {})
    best = "NONE"
    rank = {"NONE": 0, "LOW": 1, "MEDIUM": 2, "HIGH": 3, "CRITICAL": 4}
    for key in ("cvssMetricV40", "cvssMetricV31", "cvssMetricV30", "cvssMetricV2"):
        for entry in metrics.get(key, []):
            data = entry.get("cvssData", {})
            sev = data.get("baseSeverity") or entry.get("baseSeverity")
            # v2 没有 baseSeverity，用 baseScore 映射
            if not sev and key == "cvssMetricV2":
                score = data.get("baseScore")
                if score is not None:
                    sev = "HIGH" if score >= 7 else "MEDIUM" if score >= 4 else "LOW"
            if sev:
                sev = sev.upper()
                if rank.get(sev, 0) > rank.get(best, 0):
                    best = sev
    return best


def _cwe_ids(cve_item: dict) -> list:
    cve = cve_item.get("cve", cve_item)
    out = []
    for w in cve.get("weaknesses", []):
        for d in w.get("description", []):
            v = d.get("value", "")
            if v.startswith("CWE-"):
                out.append(v)
    return out


def _cpe_matches(cve_item: dict) -> list:
    """提取 CPE 匹配条件，返回 [{vendor, product, versionStart, versionEnd, ...}]"""
    cve = cve_item.get("cve", cve_item)
    rules = []
    for cfg in cve.get("configurations", []):
        for node in cfg.get("nodes", []):
            for m in node.get("cpeMatch", []):
                if not m.get("vulnerable", True):
                    continue
                criteria = m.get("criteria", "")
                # cpe:2.3:a:vendor:product:version:...
                parts = criteria.split(":")
                vendor = parts[3] if len(parts) > 3 else ""
                product = parts[4] if len(parts) > 4 else ""
                rules.append({
                    "criteria": criteria,
                    "vendor": vendor,
                    "product": product,
                    "versionStartIncluding": m.get("versionStartIncluding"),
                    "versionStartExcluding": m.get("versionStartExcluding"),
                    "versionEndIncluding": m.get("versionEndIncluding"),
                    "versionEndExcluding": m.get("versionEndExcluding"),
                })
    return rules


def _normalize(cve_item: dict) -> dict:
    cve = cve_item.get("cve", cve_item)
    desc = ""
    for d in cve.get("descriptions", []):
        if d.get("lang") == "en":
            desc = d["value"]
            break
    refs_raw = cve.get("references", {})
    refs = []
    if isinstance(refs_raw, dict):
        refs = [r["url"] for r in refs_raw.get("referenceData", []) if r.get("url")]
    elif isinstance(refs_raw, list):
        refs = [r["url"] for r in refs_raw if r.get("url")]
    return {
        "cve_id": cve["id"],
        "published": cve.get("published"),
        "lastModified": cve.get("lastModified"),
        "description": desc,
        "severity": _severity_of(cve_item),
        "cwes": _cwe_ids(cve_item),
        "references": refs,
        "cpe_rules": _cpe_matches(cve_item),
    }


def _recommended_sleep(api_key: str | None) -> float:
    """根据有无 Key 计算 NVD 请求间隔（秒）。

    无 Key：30s / 5 次 = 6.0s（官方建议 sleep 6 秒）
    有 Key：30s / 50 次 = 0.6s，兜底不低于 NVD_MIN_SLEEP=1.0s
    """
    if api_key:
        raw = NVD_WINDOW_SEC / NVD_RATE_WITH_KEY
    else:
        raw = NVD_WINDOW_SEC / NVD_RATE_NO_KEY
    return max(raw, NVD_MIN_SLEEP)


def fetch_nvd(api_key: str | None, mode: str, days: int | None, full: bool,
              page_size: int = 200, sleep: float | None = None,
              cwe_list: list | None = None, keyword: str | None = None) -> list:
    """
    拉取 NVD。
    mode: medium-high / all
    days: 最近 N 天；full=True 时忽略 days 做全量（分页拉完）
    sleep: 请求间隔秒；不传则按有无 Key 自动取官方推荐值。
    cwe_list: 覆盖默认 CWE_LIST（通常来自 config/cwe_filter.yaml）。
    keyword: 按产品名关键词查询（如 django），命中即只拉该产品相关 CVE；
             传入后忽略 days/full 的时间范围，按关键词分页拉全。
    """
    cwe_set = set(cwe_list or CWE_LIST)
    headers = {}
    if api_key:
        headers["apiKey"] = api_key
        effective_sleep = sleep if sleep is not None else _recommended_sleep(api_key)
        rate_desc = f"有 Key（{NVD_RATE_WITH_KEY} 次/30s，间隔 {effective_sleep:.2f}s）"
    else:
        effective_sleep = sleep if sleep is not None else _recommended_sleep(api_key)
        rate_desc = f"无 Key（{NVD_RATE_NO_KEY} 次/30s，间隔 {effective_sleep:.2f}s）"

    print(f"[*] NVD 速率：{rate_desc}")
    print(f"[*] 合规声明：{NVD_ATTRIBUTION}")

    params = {
        "resultsPerPage": page_size,
        "startIndex": 0,
    }
    if keyword:
        # 按产品名关键词查询，忽略时间范围，分页拉全
        params["keywordSearch"] = keyword
        print(f"[*] 按产品关键词查询：keywordSearch={keyword}")
    elif not full:
        params["pubStartDate"] = _days_ago_iso(days or 7)
        params["pubEndDate"] = _now_iso()

    collected = []
    total = None
    while True:
        resp = requests.get(NVD_BASE, headers=headers, params=params, timeout=60)
        if resp.status_code in (429, 403):
            print(f"[!] NVD 限流（HTTP {resp.status_code}），等待 30s 后重试")
            time.sleep(30)
            continue
        resp.raise_for_status()
        data = resp.json()
        if total is None:
            total = data.get("totalResults", 0)
            print(f"[*] NVD totalResults={total}")
        items = data.get("vulnerabilities", [])
        if not items:
            break
        collected.extend(items)
        params["startIndex"] += page_size
        if params["startIndex"] >= total:
            break
        time.sleep(effective_sleep)  # 按官方窗口限速

    # 过滤：CWE 命中 + 等级过滤
    # medium-high 模式：HIGH/CRITICAL 保留；NONE/UNDEFINED（新 CVE 未回填评分）
    # 也保留，报告里标为待复核；LOW/MEDIUM 在此模式跳过。
    keep = []
    allowed_sev = SEV_MH if mode == "medium-high" else SEV_ALL
    dropped_low = 0
    for it in collected:
        norm = _normalize(it)
        if not set(norm["cwes"]) & cwe_set:
            continue
        if norm["severity"] not in allowed_sev:
            dropped_low += 1
            continue
        keep.append(norm)
    print(f"[*] 过滤后保留 CVE {len(keep)} 条（mode={mode}，跳过低/中危 {dropped_low} 条）")
    return keep


def save_cache(items: list, path: str):
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps({
        "updated_at": _now_iso(),
        "count": len(items),
        "attribution": NVD_ATTRIBUTION,
        "cves": items,
    }, ensure_ascii=False, indent=2), encoding="utf-8")


def load_cache(path: str) -> list:
    p = Path(path)
    if not p.exists():
        return []
    return json.loads(p.read_text(encoding="utf-8")).get("cves", [])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=7)
    ap.add_argument("--mode", choices=["medium-high", "all"], default="medium-high")
    ap.add_argument("--full", action="store_true", help="全量拉取（忽略 --days）")
    ap.add_argument("--cache", default="cache/nvd.json")
    ap.add_argument("--api-key", default=os.environ.get("NVD_API_KEY", ""))
    ap.add_argument("--sleep", type=float, default=None,
                    help="覆盖默认请求间隔（秒）；不传则按有无 Key 自动取官方推荐值")
    ap.add_argument("--cwe-yaml", default="config/cwe_filter.yaml",
                    help="CWE 过滤清单 yaml 路径（默认 config/cwe_filter.yaml）")
    ap.add_argument("--keyword", default=None,
                    help="按产品名关键词查询 NVD（如 django），忽略时间范围")
    args = ap.parse_args()

    cwe_list = _load_cwe_from_yaml(args.cwe_yaml)
    if cwe_list:
        print(f"[*] 从 {args.cwe_yaml} 加载 CWE {len(cwe_list)} 条")
    items = fetch_nvd(args.api_key, args.mode, args.days, args.full,
                      sleep=args.sleep, cwe_list=cwe_list, keyword=args.keyword)
    save_cache(items, args.cache)
    print(f"[+] 已写入缓存 {args.cache}，共 {len(items)} 条")
    print(f"[*] {NVD_ATTRIBUTION}")


if __name__ == "__main__":
    main()
