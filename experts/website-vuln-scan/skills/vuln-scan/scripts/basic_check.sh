#!/usr/bin/env bash
###############################################################################
# basic_check.sh — 通用网站安全巡检（非侵入式基础检查）
#
# 用法:
#   ./basic_check.sh <URL> [-o <报告.md>] [--timeout <秒>] [--quiet]
#
# 示例:
#   ./basic_check.sh http://www.example.com
#   ./basic_check.sh https://api.example.com -o ./basic_report.md
#
# ⚠️ 授权与安全边界（必须遵守）:
#   1. 仅对用户自有或已获书面授权的站点使用；
#   2. 仅发普通 GET/HEAD 请求，无任何攻击性 payload；
#   3. soft-404 站必须基线比对，禁止「状态码=200 即暴露」的朴素判定；
#   4. 所有路径请求跟随重定向看最终响应（兼容 Django APPEND_SLASH 等）。
#
# 检查项: HTTPS 可用性 / 安全响应头 / 敏感路径泄露 / DEBUG 模式 /
#         /admin/ 独立页面 / 首页可用性
#
# 依赖: bash + curl + md5sum(或 macOS md5)。Windows 可在 Git Bash 下运行。
###############################################################################
set -uo pipefail

URL=""
OUT=""
TIMEOUT=15

# 敏感路径清单（通用，可按目标技术栈增删）
SENSITIVE_PATHS=(
  /.env
  /.env.bak
  /.git/HEAD
  /backup.zip
  /phpinfo.php
  /server-status
  /db.sqlite3
  /static/.env
)

# 需逐项检查的安全响应头
SECURITY_HEADERS=(
  Strict-Transport-Security
  Content-Security-Policy
  X-Frame-Options
  X-Content-Type-Options
  Referrer-Policy
)

usage() { grep '^#' "$0" | head -22; exit 1; }
[ $# -lt 1 ] && usage
URL="$1"; shift
while [ $# -gt 0 ]; do
  case "$1" in
    -o) OUT="$2"; shift 2 ;;
    --timeout) TIMEOUT="$2"; shift 2 ;;
    --quiet) QUIET=1; shift ;;
    *) shift ;;
  esac
done

# 规范化 URL
[[ "$URL" =~ ^https?:// ]] || URL="http://$URL"
URL="${URL%/}"
HOSTPORT="${URL#*://}"
HOST="${HOSTPORT%%/*}"
HOST="${HOST%%:*}"

QUIET="${QUIET:-0}"
log() { [ "$QUIET" = "1" ] || echo "[check] $*" >&2; }

md5_of() {
  if command -v md5sum >/dev/null 2>&1; then md5sum "$1" | cut -d' ' -f1
  elif command -v md5 >/dev/null 2>&1; then md5 -q "$1"
  else echo "md5-unavailable"; fi
}

tmpdir=$(mktemp -d)
trap 'rm -rf "$tmpdir"' EXIT

rnd() { echo "chk$(date +%s)$RANDOM$RANDOM"; }

# 取基线三元组: "code|size|md5"
fetch_triplet() { # $1=url  -> 写入 $2 文件, 输出三元组
  local u="$1" f="$2" c
  c=$(curl -sL -o "$f" -m "$TIMEOUT" -w '%{http_code}' "$u")
  if [ "$c" = "000" ]; then echo "unreachable"; return; fi
  echo "$c|$(wc -c < "$f" | tr -d ' ')|$(md5_of "$f")"
}

state_of() { # $1=path -> notfound / soft404 / differs|code|size
  local p="$1" t
  t=$(fetch_triplet "$URL$p" "$tmpdir/p.html")
  case "$t" in
    404*|403*|410*) echo "notfound"; return ;;
    unreachable)    echo "unreachable"; return ;;
  esac
  if [ "$BASELINE" = "unavailable" ] || [ "$BASELINE" = "unreachable" ]; then
    echo "differs|${t%%|*}|$(echo "$t" | cut -d'|' -f2)"; return
  fi
  if [ "$t" = "$BASELINE" ]; then echo "soft404"; else echo "differs|${t%%|*}|$(echo "$t" | cut -d'|' -f2)"; fi
}

# ---------- 1. 首页可用性 ----------
log "检查首页可用性 ..."
home=$(fetch_triplet "$URL/" "$tmpdir/home.html")
home_code="${home%%|*}"
if [ "$home_code" = "200" ]; then HOME_OK="✅ 200"; else HOME_OK="⚠️ ${home}"; fi

# ---------- 2. HTTPS 可用性 ----------
log "检查 HTTPS ..."
# 注意: curl 失败时 -w 也会输出 "000"，不能再 `|| echo "000"` 追加（会变成 000000 绕过判断）。
# 判定改为: 任何非 2xx~5xx 的三位状态码（000/空/异常串）都视为握手失败。
https_code=$(curl -s -o /dev/null -m "$TIMEOUT" -w '%{http_code}' "https://$HOST/" 2>/dev/null)
case "$https_code" in
  2??|3??|4??|5??)
    HTTPS_RESULT="✅ 可用（HTTPS 状态码 ${https_code}）"
    HTTPS_RISK=0
    ;;
  *)
    HTTPS_RESULT="❌ 443 无法握手（HTTPS 未启用，curl 状态码 ${https_code:-000}）"
    HTTPS_RISK=1
    ;;
esac
# HTTP 是否 301 跳转 HTTPS（仅 HTTPS 可用时才有意义）
http_loc=$(curl -s -o /dev/null -D - -m "$TIMEOUT" "$URL/" 2>/dev/null | grep -i "^Location:" | head -1 | tr -d '\r' | awk '{print $2}')
if [ "$HTTPS_RISK" = "0" ]; then
  case "$http_loc" in
    https://*) HTTP_REDIRECT="✅ HTTP 301/302 跳转 HTTPS（${http_loc}）" ;;
    "")        HTTP_REDIRECT="⚠️ HTTP 未跳转 HTTPS" ;;
    *)         HTTP_REDIRECT="⚠️ HTTP 跳转到非 HTTPS: $http_loc" ;;
  esac
else
  HTTP_REDIRECT="—（HTTPS 未启用）"
fi

# ---------- 3. 安全响应头（首页最终响应） ----------
log "检查安全响应头 ..."
curl -sL -o /dev/null -D "$tmpdir/home_hdr.txt" -m "$TIMEOUT" "$URL/"
declare -a HDR_MISSING=()
HDR_TABLE=""
for h in "${SECURITY_HEADERS[@]}"; do
  if grep -qi "^$h:" "$tmpdir/home_hdr.txt"; then
    v=$(grep -i "^$h:" "$tmpdir/home_hdr.txt" | head -1 | tr -d '\r' | cut -d' ' -f2-)
    HDR_TABLE+="| \`$h\` | ✅ 有 | \`$v\` |"$'\n'
  else
    HDR_TABLE+="| \`$h\` | ❌ 缺失 | — |"$'\n'
    HDR_MISSING+=("$h")
  fi
done
[ "${#HDR_MISSING[@]}" -gt 0 ] && HDR_RISK=1 || HDR_RISK=0

# ---------- 4. soft-404 基线 ----------
log "探测 soft-404 基线 ..."
BASELINE=$(fetch_triplet "$URL/_chk_soft404_probe_$(rnd)/" "$tmpdir/base.html")
for attempt in 2 3; do
  [ "$BASELINE" = "unreachable" ] || break
  log "基线请求失败（第 $attempt 次），重试 ..."
  sleep 2
  BASELINE=$(fetch_triplet "$URL/_chk_soft404_probe_$(rnd)/" "$tmpdir/base.html")
done
log "基线 = $BASELINE"

# ---------- 5. 敏感路径比对 ----------
log "敏感路径比对 ..."
declare -a PATH_DIFF=()
PATH_TABLE=""
for p in "${SENSITIVE_PATHS[@]}"; do
  st=$(state_of "$p")
  case "$st" in
    soft404)    PATH_TABLE+="| \`$p\` | ✅ 未暴露 | 与基线一致（通用错误页） |"$'\n' ;;
    notfound)   PATH_TABLE+="| \`$p\` | ✅ 未暴露 | 真实 404/403/410 |"$'\n' ;;
    unreachable) PATH_TABLE+="| \`$p\` | ❓ 请求失败 | 网络不可达 |"$'\n' ;;
    differs*)   PATH_TABLE+="| \`$p\` | ⚠️ 需核查 | ${st#differs|}（与基线不同） |"$'\n'
                PATH_DIFF+=("$p") ;;
  esac
done

# ---------- 6. /admin/ 独立页面 ----------
log "检查 /admin/login/ ..."
admin_st=$(state_of "/admin/login/")
case "$admin_st" in
  soft404)  ADMIN_RESULT="✅ 与基线一致，无独立页面" ;;
  notfound) ADMIN_RESULT="✅ 返回 404/403，无独立页面" ;;
  differs*) ADMIN_RESULT="⚠️ 存在独立页面（${admin_st#differs|}），公网可访问，建议限制来源 IP / 加强认证"
            ADMIN_RISK=1 ;;
  *)        ADMIN_RESULT="❓ 请求失败" ;;
esac
ADMIN_RISK="${ADMIN_RISK:-0}"

# ---------- 7. DEBUG 检测 ----------
log "检测 DEBUG 模式特征 ..."
dbg_body=$(curl -sL -m "$TIMEOUT" "$URL/_chk_debug_probe_$(rnd)/" 2>/dev/null)
if echo "$dbg_body" | grep -qE "DEBUG = True|Using the URLconf"; then
  if [ "$BASELINE" != "unavailable" ] && [ "$BASELINE" != "unreachable" ]; then
    printf '%s' "$dbg_body" > "$tmpdir/dbg.html"
    t=$(wc -c < "$tmpdir/dbg.html" | tr -d ' ')
    if [ "$t" = "$(echo "$BASELINE" | cut -d'|' -f2)" ] && \
       [ "$(md5_of "$tmpdir/dbg.html")" = "$(echo "$BASELINE" | cut -d'|' -f3)" ]; then
      DEBUG_RESULT="🟡 响应含调试特征但与 soft-404 基线一致——弱证据，无法据此确认，需运维核实 settings"
      DEBUG_RISK=0
    else
      DEBUG_RESULT="❌ 响应含 \"DEBUG = True\" / \"Using the URLconf\"——DEBUG 未关闭（高危）"
      DEBUG_RISK=1
    fi
  else
    DEBUG_RESULT="❌ 响应含调试特征（基线不可用，无法二次验证）"
    DEBUG_RISK=1
  fi
else
  DEBUG_RESULT="✅ 未发现调试特征（注：被 soft-404 覆盖时无法远程确认已修复）"
  DEBUG_RISK=0
fi

# ---------- 8. 风险等级 ----------
RISK="🟢 低"
if [ "$HTTPS_RISK" = "1" ] || [ "$DEBUG_RISK" = "1" ] || [ "${#PATH_DIFF[@]}" -gt 0 ]; then
  RISK="🔴 高"
elif [ "$HDR_RISK" = "1" ] || [ "$ADMIN_RISK" = "1" ]; then
  RISK="🟡 中"
fi

# ---------- 9. 报告 ----------
report() {
  cat <<EOF
# 通用安全巡检报告（非侵入式基础检查）

- **目标**: $URL
- **时间**: $(date '+%F %T')
- **整体风险**: $RISK
- **soft-404 基线**: \`$BASELINE\`（状态码|响应体大小|正文MD5）

## 1. HTTPS

- HTTPS 可用性: $HTTPS_RESULT
- HTTP→HTTPS 跳转: $HTTP_REDIRECT

## 2. 首页可用性

- $HOME_OK

## 3. 安全响应头

| 响应头 | 有无 | 值 |
|---|---|---|
$HDR_TABLE

## 4. 敏感路径

判定规则：与 soft-404 基线一致或真实 404/403/410 ⇒ 未暴露；与基线不同 ⇒ 需人工核查。

| 路径 | 判定 | 说明 |
|---|---|---|
$PATH_TABLE

## 5. /admin/login/

- $ADMIN_RESULT

## 6. DEBUG 模式

- $DEBUG_RESULT

## 7. 修复建议（按优先级，仅命中项相关）

1. **HTTPS 未启用时**：申请证书（Let's Encrypt 免费），443 启用 TLS，HTTP 301 强制跳转，并加 HSTS；
2. **确认 DEBUG 未关闭时**：生产环境 \`DEBUG = False\`，关闭详细错误页（泄露 URLconf/设置/环境变量，高危）；
3. **敏感路径需核查时**：人工确认响应内容，若泄露真实文件（.env 含密钥、.git 可还原源码、backup.zip 含数据）立即移除并轮换全部泄露凭据；
4. **缺安全头时**：补 \`X-Frame-Options\`/\`X-Content-Type-Options\`/\`CSP\`/\`Referrer-Policy\`/\`HSTS\`（nginx add_header 或中间件统一加）；
5. **/admin/ 公网可访问时**：限制来源 IP、改非默认路径、启用强二次认证；
6. **soft-404 时**：未知路径返回真实 404，避免掩盖路径泄露判定、浪费巡检信噪比。

> 本报告为非侵入式探测结果，不构成完整渗透测试。标记「需核查」的项建议人工确认后再定级。
EOF
}

if [ -n "$OUT" ]; then
  report > "$OUT"
  log "报告已写入: $OUT"
  [ "$QUIET" = "1" ] || cat "$OUT"
else
  report
fi

# 退出码: 0=无高危, 1=存在高危发现（便于 cron/CI 判断）
if [ "$HTTPS_RISK" = "1" ] || [ "$DEBUG_RISK" = "1" ] || [ "${#PATH_DIFF[@]}" -gt 0 ]; then
  exit 1
fi
exit 0
