"""
report.py
汇总情报匹配结果 + nuclei 验证结果 + HTTP 配置风险 + 基础巡检 + 缓存投毒，
生成 Markdown / JSON 报告。
"""
import json
from datetime import datetime
from pathlib import Path

# NVD 合规声明（每次报告都必须带上，对外发布时显著展示）
NVD_ATTRIBUTION = (
    "This product uses data from the NVD API but is not endorsed or certified by the NVD."
)

SEV_EMOJI = {"CRITICAL": "🔴", "HIGH": "🟠", "MEDIUM": "🟡", "LOW": "⚪", "NONE": "⚪"}
CONF_EMOJI = {"CRITICAL": "🔴", "HIGH": "🟠", "MEDIUM": "🟡", "LOW": "⚪", "NONE": "—"}


def build_report(target, fp, matched, nuclei_result, mode, scan_time,
                 config_result=None, basic_result=None, cache_result=None) -> dict:
    findings = nuclei_result.get("findings", [])
    # 把 nuclei 命中的模板与匹配 CVE 对齐
    nuclei_cves = set()
    for f in findings:
        cid = f.get("template-id") or f.get("templateID") or ""
        if cid.startswith("CVE-"):
            nuclei_cves.add(cid)

    verified = []
    pending = []
    for m in matched:
        item = {
            "cve_id": m["cve_id"],
            "severity": m["severity"],
            "cwes": m["cwes"],
            "description": m["description"],
            "matched_component": m["matched_component"],
            "matched_product": m.get("matched_product", ""),
            "references": m["references"],
            "verified": m["cve_id"] in nuclei_cves,
        }
        if item["verified"]:
            verified.append(item)
        else:
            pending.append(item)

    return {
        "scan_time": scan_time,
        "target": target,
        "url": fp.get("url"),
        "ip": fp.get("ip"),
        "mode": mode,
        "fingerprint": fp.get("components", []),
        "matched_count": len(matched),
        "verified_count": len(verified),
        "verified": verified,
        "pending_intel": pending,
        "nuclei_raw": nuclei_result,
        "nuclei_stats": {
            "templates_used": nuclei_result.get("templates_used", 0),
            "dast_only": nuclei_result.get("dast_only", []),
            "missing_templates": nuclei_result.get("missing_templates", []),
            "ran": nuclei_result.get("ran", False),
        },
        "config_check": config_result,
        "basic_patrol": basic_result,
        "cache_poison": cache_result,
        "attribution": NVD_ATTRIBUTION,
    }


def _render_config_check(config_result: dict) -> list:
    lines = []
    lines.append("## HTTP 服务器配置风险（自研检测）")
    if not config_result:
        lines.append("_已跳过（--skip-config-check）。_")
        return lines
    if not config_result.get("reachable"):
        lines.append(f"> ⚠️ 首页不可达：{config_result['risks'][0]['msg'] if config_result['risks'] else '请求失败'}")
        return lines

    from config_check import overall_level
    lvl = overall_level(config_result)
    lines.append(f"- 首页状态码：{config_result['status_code']}；整体配置风险：{CONF_EMOJI.get(lvl,'')} {lvl}")
    lines.append("")
    if not config_result["risks"]:
        lines.append("_未发现配置风险。_")
        return lines
    lines.append("| 等级 | 风险 | 说明 |")
    lines.append("|---|---|---|")
    for r in config_result["risks"]:
        lines.append(f"| {CONF_EMOJI.get(r['level'],'')} {r['level']} | `{r['risk']}` | {r['msg']} |")
    lines.append("")
    return lines


def _render_shell_section(title: str, result: dict | None, skipped: str) -> list:
    lines = []
    lines.append(f"## {title}")
    if result is None:
        lines.append(f"_{skipped}_")
        return lines
    if not result.get("ran"):
        lines.append(f"> ⚠️ {result.get('error', '未运行')}")
        return lines
    if result.get("error"):
        lines.append(f"> ⚠️ {result['error']}")
    if result.get("report_md"):
        # 脚本自带完整 Markdown，去掉其一级标题避免层级重复，正文内嵌
        body = result["report_md"]
        for ln in body.splitlines():
            if ln.startswith("# "):
                continue
            lines.append(ln)
    else:
        lines.append(f"_未生成报告文本（退出码 {result.get('exit_code')}）。_")
    lines.append("")
    return lines


def to_markdown(report: dict) -> str:
    lines = []
    lines.append(f"# 漏洞扫描报告 — {report['target']}")
    lines.append("")
    lines.append(f"- 扫描时间：{report['scan_time']}")
    lines.append(f"- 目标 URL：{report['url']}")
    lines.append(f"- 解析 IP：{report['ip']}")
    lines.append(f"- 模式：{report['mode']}（{'仅中/高/严重' if report['mode']=='medium-high' else '全等级'}）")
    lines.append(f"- 情报匹配 CVE：{report['matched_count']}，已验证：{report['verified_count']}")
    lines.append("")

    lines.append("## 识别到的组件")
    for c in report["fingerprint"]:
        ver = c.get("version") or "未知版本"
        lines.append(f"- **{c['name']}** {ver}（来源：{c['source']}）")
    lines.append("")

    lines.append("## 已验证漏洞（Nuclei 命中）")
    if not report["verified"]:
        lines.append("_无已验证命中。_")
    for v in report["verified"]:
        e = SEV_EMOJI.get(v["severity"], "")
        lines.append(f"### {e} {v['cve_id']} [{v['severity']}]")
        lines.append(f"- CWE：{', '.join(v['cwes'])}")
        lines.append(f"- 命中组件：{v['matched_component']['name']} {v['matched_component'].get('version') or ''}")
        lines.append(f"- 描述：{v['description'][:400]}")
        if v["references"]:
            lines.append("- 参考：")
            for r in v["references"][:5]:
                lines.append(f"  - {r}")
        lines.append("")

    # Nuclei 验证覆盖情况
    stats = report.get("nuclei_stats", {})
    lines.append("## Nuclei 验证覆盖情况")
    if not stats.get("ran"):
        lines.append("_未发起 Nuclei 主动验证。_")
    else:
        lines.append(f"- 实际执行 http 模板：{stats.get('templates_used', 0)} 个")
        dast = stats.get("dast_only", [])
        miss = stats.get("missing_templates", [])
        if dast:
            lines.append(f"- 仅有 dast 模板（需爬取/fuzz 上下文，未直接验证）：{', '.join(dast)}")
        if miss:
            lines.append(f"- 本地模板库无对应模板：{', '.join(miss)}")
    lines.append("")

    # 融合新增章节：HTTP 配置风险
    lines += _render_config_check(report.get("config_check"))

    # 融合新增章节：通用基础巡检
    lines += _render_shell_section(
        "通用基础巡检（HTTPS / 安全头 / 敏感路径 / DEBUG / admin）",
        report.get("basic_patrol"),
        "已跳过（--skip-basic-patrol）。",
    )

    # 融合新增章节：缓存投毒无害化探测
    lines += _render_shell_section(
        "缓存投毒无害化探测",
        report.get("cache_poison"),
        "已跳过（--skip-cache-poison）。",
    )

    lines.append("## 情报匹配但未验证（需人工复核）")
    if not report["pending_intel"]:
        lines.append("_无。_")
    for v in report["pending_intel"]:
        e = SEV_EMOJI.get(v["severity"], "")
        comp = v["matched_component"]
        ver = comp.get("version") or "未知版本"
        lines.append(f"- {e} **{v['cve_id']}** [{v['severity']}] — {comp['name']} {ver}")
        if v.get("matched_product"):
            lines.append(f"  - 命中 CPE：{v['matched_product']}")
        if v["cwes"]:
            lines.append(f"  - CWE：{', '.join(v['cwes'])}")
        if v["description"]:
            lines.append(f"  - 描述：{v['description'][:400]}")
        if v["references"]:
            lines.append("  - 参考：")
            for r in v["references"][:5]:
                lines.append(f"    - {r}")
    lines.append("")

    if report["nuclei_raw"].get("error"):
        lines.append(f"> ⚠️ Nuclei 提示：{report['nuclei_raw']['error']}")
    if report["nuclei_raw"].get("install_hint"):
        lines.append("")
        lines.append("> 💡 " + report["nuclei_raw"]["install_hint"].replace("\n", "\n> "))

    lines.append("")
    lines.append("---")
    lines.append(f"> {NVD_ATTRIBUTION}")

    return "\n".join(lines)


def write_reports(report: dict, out_dir: str) -> tuple:
    p = Path(out_dir)
    p.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    json_path = p / f"report_{stamp}.json"
    md_path = p / f"report_{stamp}.md"
    json_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    md_path.write_text(to_markdown(report), encoding="utf-8")
    return str(json_path), str(md_path)
