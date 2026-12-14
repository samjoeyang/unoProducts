"""
run_nuclei.py
调用 Nuclei 对目标做低速率验证扫描。
- 按命中 CVE 编号在本地模板库定位真实模板文件，用 -t 传入（-id 在 .nuclei-ignore 下不可靠）
- 未安装 nuclei 时退化为仅做情报匹配，不报错
- 提供安装检测与安装提示，是否安装由用户选择（不自动安装）
- 输出 JSON 结果供报告模块消费
"""
import json
import shutil
import subprocess
import os
from pathlib import Path

# 官方安装渠道（用户选择安装时参考）
NUCLEI_INSTALL_HINTS = [
    "官方预编译二进制（推荐）：https://github.com/projectdiscovery/nuclei/releases",
    "go install：go install github.com/projectdiscovery/nuclei/v2/cmd/nuclei@latest",
    "安装后首次运行需更新模板：nuclei -update-templates",
]

# 模板库根目录候选（按优先级），定位 CVE 模板时逐个查找
def _template_roots() -> list:
    candidates = []
    env = os.environ.get("NUCLEI_TEMPLATES_DIR")
    if env:
        candidates.append(Path(env).expanduser())
    home = Path.home()
    candidates += [
        home / "nuclei-templates",
        Path("/root/nuclei-templates"),
        home / ".config/nuclei/nuclei-templates",
    ]
    out = []
    for p in candidates:
        try:
            if p.exists():
                out.append(p)
        except (PermissionError, OSError):
            continue
    return out


def _build_template_index() -> dict:
    """一次性扫描模板库，建立 {CVE-ID: {'http': path, 'dast': bool}} 索引，
    避免对每条 CVE 重复全目录 rglob。"""
    index = {}
    for root in _template_roots():
        for sub in ("http", "dast"):
            d = root / sub
            try:
                if not d.exists():
                    continue
            except (PermissionError, OSError):
                continue
            for p in d.rglob("CVE-*.yaml"):
                cve = p.stem
                entry = index.setdefault(cve, {})
                if sub == "http" and "http" not in entry:
                    entry["http"] = str(p)
                elif sub == "dast":
                    entry["dast"] = True
    return index


def _locate_template(cve_id: str, index: dict | None = None) -> str | None:
    """在模板库 http/ 目录下按 CVE 编号定位传统可直接执行的模板。
    dast/ 目录模板依赖爬取/fuzz 上下文，单 URL 直接跑不起来，这里不选用。
    找不到返回 None。"""
    if index is None:
        index = _build_template_index()
    return index.get(cve_id, {}).get("http")


def _has_dast_template(cve_id: str, index: dict | None = None) -> bool:
    """该 CVE 是否仅有 dast 模板（需爬取上下文，未直接验证）。"""
    if index is None:
        index = _build_template_index()
    return index.get(cve_id, {}).get("dast", False)


def nuclei_available() -> bool:
    return shutil.which("nuclei") is not None


def describe_missing() -> str:
    """未安装时返回给用户的提示文案（含安装选项，由用户决定是否安装）。"""
    lines = [
        "nuclei 未安装，当前仅输出情报匹配结果（未做主动验证）。",
        "如需对命中 CVE 做低速率主动验证，可选择安装 nuclei，安装方式：",
    ]
    lines += [f"  - {h}" for h in NUCLEI_INSTALL_HINTS]
    lines.append("是否安装由你决定；不安装也可继续使用情报匹配结果。")
    return "\n".join(lines)


def try_install() -> dict:
    """尝试用 go install 安装 nuclei（仅在用户明确同意后由主流程调用）。
    返回 {ok, message}。"""
    if nuclei_available():
        return {"ok": True, "message": "nuclei 已安装，无需重复安装。"}
    try:
        proc = subprocess.run(
            ["go", "install", "github.com/projectdiscovery/nuclei/v2/cmd/nuclei@latest"],
            capture_output=True, text=True, timeout=300,
            env={**os.environ, "GOFLAGS": ""},
        )
    except FileNotFoundError:
        return {"ok": False, "message": "未检测到 go 命令，请改用官方预编译二进制安装。"}
    except subprocess.TimeoutExpired:
        return {"ok": False, "message": "go install 超时，可重试或改用官方预编译二进制。"}
    if proc.returncode == 0 and nuclei_available():
        return {"ok": True, "message": "nuclei 安装成功，建议先执行 nuclei -update-templates 更新模板。"}
    err = (proc.stderr or proc.stdout or "").strip()[-300:]
    return {"ok": False, "message": f"go install 失败：{err}；可改用官方预编译二进制。"}


def run_nuclei(target: str, matched_cves: list, out_json: str,
               rate_limit: int = 30, timeout: int = 10, concurrency: int = 10) -> dict:
    """
    返回 {ran: bool, findings: [...], raw_path: str, error: str|None, install_hint: str|None}
    """
    if not nuclei_available():
        return {
            "ran": False,
            "findings": [],
            "raw_path": "",
            "error": "nuclei 未安装，仅输出情报匹配结果",
            "install_hint": describe_missing(),
        }

    # 构造目标 URL
    url = target if target.startswith("http") else f"http://{target}"

    # 按命中 CVE 在本地模板库定位真实模板文件，用 -t 传入
    # （仅用 -id 在 .nuclei-ignore / dast 目录下会被排除，导致 no templates provided）
    cve_ids = [c["cve_id"] for c in matched_cves]
    index = _build_template_index()
    template_files = []
    missing_templates = []
    dast_only = []
    for cid in cve_ids:
        tpath = _locate_template(cid, index)
        if tpath:
            template_files.append(tpath)
        elif _has_dast_template(cid, index):
            dast_only.append(cid)
        else:
            missing_templates.append(cid)

    cmd = [
        "nuclei",
        "-u", url,
        "-json-export", out_json,
        "-rate-limit", str(rate_limit),
        "-timeout", str(timeout),
        "-c", str(concurrency),
        "-silent",
        "-no-color",
        # 跳过模板库自动更新检查（api.github.com 限流时避免报错中断）
        "-disable-update-check",
    ]

    if template_files:
        cmd += ["-t", ",".join(template_files)]
    else:
        # 没有可直接执行的 http 模板：不发起扫描，仅返回情报结果
        note = "命中 CVE 在本地模板库均无 http 可执行模板，未做主动验证"
        if dast_only:
            note += (f"；{len(dast_only)} 条仅有 dast 模板（需爬取/fuzz 上下文，未直接验证）")
        return {
            "ran": False,
            "findings": [],
            "raw_path": "",
            "error": note,
            "install_hint": None,
            "missing_templates": missing_templates,
            "dast_only": dast_only,
            "templates_used": 0,
        }

    try:
        proc = subprocess.run(
            cmd, capture_output=True, text=True, timeout=600,
            env={**os.environ, "NO_COLOR": "1"},
        )
    except subprocess.TimeoutExpired:
        return {"ran": True, "findings": [], "raw_path": out_json,
                "error": "nuclei 扫描超时",
                "missing_templates": missing_templates,
                "templates_used": len(template_files)}
    except FileNotFoundError:
        return {"ran": False, "findings": [], "raw_path": "",
                "error": "nuclei 可执行文件不存在"}

    findings = []
    p = Path(out_json)
    if p.exists():
        raw = p.read_text(encoding="utf-8").strip()
        if raw:
            # -json-export 输出单个 JSON 数组；同时兼容逐行 JSON
            try:
                data = json.loads(raw)
                if isinstance(data, list):
                    findings = [x for x in data if isinstance(x, dict)]
                elif isinstance(data, dict):
                    findings = [data]
            except json.JSONDecodeError:
                for line in raw.splitlines():
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        obj = json.loads(line)
                        if isinstance(obj, dict):
                            findings.append(obj)
                    except json.JSONDecodeError:
                        continue

    # nuclei 在无命中时也会以非零退出码报 "no templates provided"，属正常，不当作错误
    err = None
    if proc.returncode != 0 and "no templates provided" not in (proc.stderr or ""):
        err = (proc.stderr or "").strip()[:500]

    return {
        "ran": True,
        "findings": findings,
        "raw_path": out_json,
        "error": err,
        "missing_templates": missing_templates,
        "dast_only": dast_only,
        "templates_used": len(template_files),
    }


if __name__ == "__main__":
    import sys
    matched = json.load(open(sys.argv[2]))
    print(json.dumps(run_nuclei(sys.argv[1], matched, sys.argv[3]),
                     ensure_ascii=False, indent=2))
