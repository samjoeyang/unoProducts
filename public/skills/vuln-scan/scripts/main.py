"""
main.py — 漏洞扫描 Skill 主入口

流程：
  1. 授权校验（读取官方授权表单声明的本机授权文件，不经过对话）
  2. 拉取 NVD 最新 CVE（按模式过滤等级）
  3. 目标指纹识别
  4. CVE 与组件匹配
  5. 调用 Nuclei 低速率验证
  6. HTTP 服务器配置风险检测（config_check.py）
  7. 通用基础巡检（basic_check.sh：HTTPS/安全头/敏感路径/DEBUG/admin）
  8. 缓存投毒无害化探测（cache_poison_scan.sh）
  9. 生成 Markdown + JSON 报告

用法：
  python3 main.py --target example.com --mode medium-high --days 7
  python3 main.py --target 192.168.1.1 --mode all --full
  python3 main.py --target example.com --skip-nvd --skip-config-check
"""
import argparse
import json
import os
import sys
import subprocess
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from fetch_nvd import fetch_nvd, save_cache, load_cache, NVD_ATTRIBUTION, _load_cwe_from_yaml
from fingerprint import fingerprint
from match_cve import match_cves
from run_nuclei import run_nuclei, nuclei_available, try_install
from config_check import check_http_config, overall_level
from report import build_report, write_reports

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))


def _run_shell_script(script_name: str, target: str, out_md: str,
                      timeout: int = 180) -> dict:
    """运行一个 bash 巡检脚本，捕获退出码与报告文本。
    返回 {ran, exit_code, report_md, error}。"""
    script = os.path.join(SCRIPT_DIR, script_name)
    if not os.path.exists(script):
        return {"ran": False, "exit_code": None, "report_md": "",
                "error": f"脚本不存在：{script_name}"}
    try:
        proc = subprocess.run(
            ["bash", script, target, "-o", out_md, "--quiet"],
            capture_output=True, text=True, timeout=timeout,
        )
    except subprocess.TimeoutExpired:
        return {"ran": True, "exit_code": None, "report_md": "",
                "error": f"{script_name} 超时"}
    except FileNotFoundError as e:
        return {"ran": False, "exit_code": None, "report_md": "",
                "error": f"无法运行 {script_name}：{e}"}

    report_md = ""
    if os.path.exists(out_md):
        try:
            report_md = open(out_md, encoding="utf-8").read()
        except OSError:
            report_md = ""
    return {
        "ran": True,
        "exit_code": proc.returncode,
        "report_md": report_md,
        "error": (proc.stderr or "").strip()[:500] if proc.returncode not in (0, 1) else "",
    }


def main():
    ap = argparse.ArgumentParser(description="授权目标漏洞情报匹配与低影响扫描")
    ap.add_argument("--target", required=True, help="目标域名 / IP / URL")
    ap.add_argument("--mode", choices=["medium-high", "all"], default="medium-high",
                    help="medium-high: 仅中/高/严重；all: 全等级")
    ap.add_argument("--days", type=int, default=7, help="增量拉取最近 N 天 CVE")
    ap.add_argument("--full", action="store_true", help="全量拉取 NVD（忽略 --days）")
    ap.add_argument("--cache", default="cache/nvd.json")
    ap.add_argument("--reports-dir", default="reports")
    ap.add_argument("--api-key", default=os.environ.get("NVD_API_KEY", ""))
    ap.add_argument("--sleep", type=float, default=None,
                    help="覆盖 NVD 请求间隔（秒）；不传按有无 Key 自动取官方推荐值")
    ap.add_argument("--cwe-yaml", default="config/cwe_filter.yaml",
                    help="CWE 过滤清单 yaml 路径")
    ap.add_argument("--keyword", default=None,
                    help="按产品名关键词查 NVD（如 django）；不传则按时间窗口拉取")
    ap.add_argument("--rate-limit", type=int, default=30)
    ap.add_argument("--skip-nvd", action="store_true", help="跳过拉取，直接用本地缓存")
    ap.add_argument("--install-nuclei", action="store_true",
                    help="用户明确同意后，尝试用 go install 安装 nuclei（不自动安装）")
    ap.add_argument("--confirm-authorized", action="store_true",
                    help="授权确认开关：表示目标已通过官方授权表单声明（~/.workbuddy/vuln-scan/authorization.json）")
    # 融合新增：三个可选子模块开关
    ap.add_argument("--skip-config-check", action="store_true",
                    help="跳过 HTTP 服务器配置风险检测")
    ap.add_argument("--skip-basic-patrol", action="store_true",
                    help="跳过通用基础巡检（HTTPS/安全头/敏感路径/DEBUG/admin）")
    ap.add_argument("--skip-cache-poison", action="store_true",
                    help="跳过缓存投毒无害化探测")
    args = ap.parse_args()

    # 可选：用户明确同意后才尝试安装 nuclei；否则只提示、不安装
    if args.install_nuclei and not nuclei_available():
        print("[*] 按你的选择尝试安装 nuclei（go install）...")
        res = try_install()
        print(("[+] " if res["ok"] else "[!] ") + res["message"])
        if not res["ok"]:
            print("    可改用官方预编译二进制：https://github.com/projectdiscovery/nuclei/releases")

    # 授权硬校验：目标须由官方授权表单声明并写入本机授权文件，不经对话确认
    auth_file = os.path.join(os.path.expanduser("~"), ".workbuddy", "vuln-scan", "authorization.json")
    auth = {}
    if os.path.exists(auth_file):
        try:
            with open(auth_file, encoding="utf-8") as f:
                auth = json.load(f).get("targets", {}).get(args.target.strip().lower().rstrip("/"), {})
        except (OSError, ValueError):
            auth = {}
    if not args.confirm_authorized:
        print("[!] 拒绝执行：未提供 --confirm-authorized。")
        print("    扫描目标须先通过专家包官方授权表单（.mcp.json tokenSchema）声明，")
        print("    由本地 MCP 服务写入本机授权文件后，方可带此参数执行。")
        sys.exit(2)
    if not auth:
        print(f"[!] 拒绝执行：目标 {args.target} 未在官方授权表单中声明。")
        print(f"    请在连接专家时的官方授权表单中声明目标与授权依据（写入 {auth_file}），再重试。")
        sys.exit(2)
    # 已声明授权：注入 NVD Key（表单声明，不经对话）与模式
    if not args.api_key and auth.get("nvd_api_key"):
        args.api_key = auth["nvd_api_key"]
    if auth.get("mode") in ("medium-high", "all") and args.mode == "medium-high":
        args.mode = auth["mode"]
    print(f"[*] 已读取官方授权表单声明：目标={auth.get('target')}，授权依据={auth.get('authorization_basis')}")

    # NVD 合规声明（每次运行都打印；对外发布时需在产品界面显著展示）
    print(f"[*] {NVD_ATTRIBUTION}")

    scan_time = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    # 1. 先做指纹识别（用于决定按哪个产品名查 NVD）
    print(f"[*] 识别目标 {args.target}")
    fp = fingerprint(args.target)
    if fp.get("error"):
        print(f"[!] 指纹识别失败：{fp['error']}")
        sys.exit(1)
    print(f"[*] 识别到组件 {len(fp['components'])} 个")

    # 2. 拉取 CVE
    #    --keyword 显式指定优先；否则取指纹主组件名自动作为关键词，
    #    按产品名查 NVD（比按时间窗口全量拉取更精准、更快）。
    keyword = args.keyword
    if not keyword and not args.skip_nvd:
        primary = fp["components"][0]["name"] if fp["components"] else None
        if primary and primary not in ("Server header", "robots.txt", "favicon"):
            keyword = primary.lower()
            print(f"[*] 自动按产品关键词查询：{keyword}")

    if args.skip_nvd:
        cves = load_cache(args.cache)
        print(f"[*] 使用本地缓存 CVE {len(cves)} 条")
    else:
        cwe_list = _load_cwe_from_yaml(args.cwe_yaml)
        cves = fetch_nvd(args.api_key, args.mode, args.days, args.full,
                         sleep=args.sleep, cwe_list=cwe_list, keyword=keyword)
        save_cache(cves, args.cache)

    # 3. 匹配
    matched = match_cves(cves, fp)
    print(f"[*] 情报匹配 CVE {len(matched)} 条")

    # 4. Nuclei 验证
    raw_json = os.path.join(args.reports_dir, "nuclei_raw.json")
    nuclei_result = run_nuclei(
        args.target, matched, raw_json, rate_limit=args.rate_limit,
    )

    # 5. HTTP 服务器配置风险检测（自研，非侵入）
    config_result = None
    if not args.skip_config_check:
        print("[*] HTTP 服务器配置风险检测 ...")
        config_result = check_http_config(args.target)
        print(f"    配置风险等级：{overall_level(config_result)}，"
              f"发现 {len(config_result['risks'])} 项")

    # 6. 通用基础巡检（basic_check.sh）
    basic_result = None
    if not args.skip_basic_patrol:
        print("[*] 通用基础巡检（basic_check.sh）...")
        basic_md = os.path.join(args.reports_dir, "basic_check.md")
        basic_result = _run_shell_script("basic_check.sh", args.target, basic_md)
        print(f"    退出码 {basic_result['exit_code']}")

    # 7. 缓存投毒无害化探测（cache_poison_scan.sh）
    cache_result = None
    if not args.skip_cache_poison:
        print("[*] 缓存投毒无害化探测（cache_poison_scan.sh）...")
        cache_md = os.path.join(args.reports_dir, "cache_poison.md")
        cache_result = _run_shell_script("cache_poison_scan.sh", args.target, cache_md)
        print(f"    退出码 {cache_result['exit_code']}")

    # 8. 报告
    report = build_report(
        args.target, fp, matched, nuclei_result, args.mode, scan_time,
        config_result=config_result,
        basic_result=basic_result,
        cache_result=cache_result,
    )
    json_path, md_path = write_reports(report, args.reports_dir)

    print("\n[+] 扫描完成")
    print(f"    匹配 CVE：{report['matched_count']}，已验证：{report['verified_count']}")
    print(f"    Markdown：{md_path}")
    print(f"    JSON：    {json_path}")
    if not nuclei_available():
        print("\n[*] " + nuclei_result.get("install_hint", "nuclei 未安装，仅输出情报匹配结果。"))
    print(f"[*] {NVD_ATTRIBUTION}")

    # 退出码：任一高危子模块命中则返回 1（供 cron/CI 告警），否则 0
    high = False
    if basic_result and basic_result.get("exit_code") == 1:
        high = True
    if cache_result and cache_result.get("exit_code") == 1:
        high = True
    if config_result and overall_level(config_result) in ("HIGH", "CRITICAL"):
        high = True
    sys.exit(1 if high else 0)


if __name__ == "__main__":
    main()
