"""
match_cve.py
把指纹识别出的组件（名+版本）与 NVD CVE 的 CPE 规则做版本范围匹配。
匹配上的 CVE 进入待验证列表。
"""
import json
import re
from packaging import version as pv


def _version_in_range(ver: str, rule: dict) -> bool:
    """判断 ver 是否落在 CPE 规则的版本范围内。"""
    if not ver:
        # 没有版本号时，只做组件名匹配，保守返回 True 交给 nuclei 验证
        return True
    try:
        v = pv.parse(ver)
    except Exception:
        return True

    for field, op in [
        ("versionStartIncluding", lambda a, b: a >= b),
        ("versionStartExcluding", lambda a, b: a > b),
        ("versionEndIncluding", lambda a, b: a <= b),
        ("versionEndExcluding", lambda a, b: a < b),
    ]:
        bound = rule.get(field)
        if not bound:
            continue
        try:
            bv = pv.parse(bound)
        except Exception:
            continue
        if not op(v, bv):
            return False
    return True


# 组件名归一化：指纹识别名 -> CPE vendor/product 关键字
ALIAS = {
    "nginx": ["nginx"],
    "Apache HTTP Server": ["apache", "httpd"],
    "Microsoft IIS": ["iis", "internet_information_services"],
    "OpenResty": ["openresty"],
    "PHP": ["php"],
    "WordPress": ["wordpress"],
    "Drupal": ["drupal"],
    "Joomla": ["joomla"],
    "Magento": ["magento"],
    "Laravel": ["laravel"],
    "Next.js": ["nextjs", "next.js"],
    "Spring Boot Actuator": ["spring_boot", "spring"],
    "ASP.NET": ["asp.net", "aspnet"],
    "Django": ["django"],
    "Express": ["express"],
}


def _name_hit(component_name: str, rule_product: str) -> bool:
    aliases = ALIAS.get(component_name, [component_name.lower()])
    rp = rule_product.lower()
    for a in aliases:
        if rp == a:
            return True
        # 别名作为独立词出现（django 框架本身），排除 django_crm / django-anymail 等生态包
        if re.search(rf"(?<![a-z0-9_-]){re.escape(a)}(?![a-z0-9_-])", rp):
            return True
    return False


def match_cves(cves: list, fingerprint_result: dict) -> list:
    """
    cves: fetch_nvd 输出的标准化 CVE 列表
    fingerprint_result: fingerprint.fingerprint() 的返回
    返回匹配上的 CVE 列表，附带 matched_component。
    """
    components = fingerprint_result.get("components", [])
    hits = []
    for cve in cves:
        for rule in cve["cpe_rules"]:
            for comp in components:
                if not _name_hit(comp["name"], rule["product"]):
                    continue
                if not _version_in_range(comp.get("version") or "", rule):
                    continue
                hits.append({
                    **cve,
                    "matched_component": comp,
                    "matched_rule": rule,
                    "matched_product": rule.get("product", ""),
                })
                break
            if any(h["cve_id"] == cve["cve_id"] for h in hits):
                break
    # 去重（同一 CVE 可能被多条规则命中）
    seen = set()
    uniq = []
    for h in hits:
        if h["cve_id"] in seen:
            continue
        seen.add(h["cve_id"])
        uniq.append(h)
    # 按等级排序：CRITICAL > HIGH > MEDIUM > LOW
    rank = {"CRITICAL": 4, "HIGH": 3, "MEDIUM": 2, "LOW": 1, "NONE": 0}
    uniq.sort(key=lambda x: rank.get(x["severity"], 0), reverse=True)
    return uniq


if __name__ == "__main__":
    import sys
    cves = json.load(open(sys.argv[1]))["cves"]
    fp = json.load(open(sys.argv[2]))
    print(json.dumps(match_cves(cves, fp), ensure_ascii=False, indent=2))
