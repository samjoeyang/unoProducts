#!/usr/bin/env bash
###############################################################################
# cache_poison_scan.sh — WEB 缓存投毒无害化探测
#
# 用法:
#   ./cache_poison_scan.sh <URL> [-o <报告.md>] [--timeout <秒>] [--quiet]
#
# 示例:
#   ./cache_poison_scan.sh http://www.example.com
#   ./cache_poison_scan.sh https://api.example.com -o ./cache_report.md
#
# ⚠️ 授权与安全边界（必须遵守）:
#   1. 仅对用户自有或已获书面授权的站点使用；
#   2. 全程无害化: 测试值只用无害域名(wcp-test.example.com)，不注入
#      script/javascript: 等攻击性 payload；
#   3. 每个请求携带随机独特查询参数隔离缓存，污染即使发生也只影响
#      无人访问的 URL，且在站点 max-age(通常≤60s) 内自愈；
#   4. 不做真实投毒、不重放、不放大。
#
# 依赖: bash + curl + md5sum(或 macOS md5)。Windows 可在 Git Bash 下运行。
###############################################################################
set -uo pipefail

URL=""
OUT=""
TIMEOUT=15
TEST_VAL="wcp-test.example.com"
REDIR_VAL="wcp-redir.example.com"

# 待探测的"可能未纳入缓存键"的请求头（业界缓存投毒常见面）
PROBE_HEADERS=(
  X-Forwarded-Host
  X-Host
  X-Original-URL
  X-Rewrite-URL
  X-Forwarded-Proto
  X-Forwarded-Port
  X-Forwarded-Scheme
  X-Original-Host
  X-Forwarded-Server
  X-HTTP-Host-Override
)

# 可能触发 301/302 的常见路径（用于测重定向投毒面）
REDIR_PROBE_PATHS=(/news /admin /login /blog /about /user /index)

usage() { grep '^#' "$0" | head -20; exit 1; }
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

# 规范化 URL（补协议头、去尾部斜杠差异）
[[ "$URL" =~ ^https?:// ]] || URL="http://$URL"
URL="${URL%/}"
HOST="${URL#*://}"

QUIET="${QUIET:-0}"
log() { [ "$QUIET" = "1" ] || echo "[scan] $*" >&2; }

# md5 兼容（Linux: md5sum；macOS: md5 -q）
md5_of() {
  if command -v md5sum >/dev/null 2>&1; then md5sum "$1" | cut -d' ' -f1
  elif command -v md5 >/dev/null 2>&1; then md5 -q "$1"
  else echo "md5-unavailable"; fi
}

tmpdir=$(mktemp -d)
trap 'rm -rf "$tmpdir"' EXIT

rnd() { echo "wcp$(date +%s)$RANDOM$RANDOM"; }

# ---------- 1. soft-404 基线（区分"真暴露"与"泛回错误页"） ----------
log "探测 soft-404 基线 ..."
probe_url="$URL/_wcp_soft404_probe_$(rnd)/"
BASELINE=""
for attempt in 1 2 3; do
  rm -f "$tmpdir/base.html"
  code=$(curl -sL -o "$tmpdir/base.html" -m "$TIMEOUT" -w '%{http_code}' "$probe_url")
  if [ "$code" != "000" ] && [ -s "$tmpdir/base.html" ]; then
    size=$(wc -c < "$tmpdir/base.html" | tr -d ' ')
    md5=$(md5_of "$tmpdir/base.html")
    BASELINE="$code|$size|$md5"
    break
  fi
  log "基线请求失败（第 $attempt 次，code=${code}），重试 ..."
  sleep 2
done
if [ -z "$BASELINE" ]; then
  BASELINE="unavailable"
  log "⚠️ 基线三次均失败，敏感路径判定将退化为「仅看状态码」模式（soft-404 站可能误报）"
fi
log "基线 = $BASELINE"

# 路径状态: notfound(真404/403) / soft404(与基线一致) / differs
path_state() {
  local p="$1" c s m
  c=$(curl -sL -o "$tmpdir/p.html" -m "$TIMEOUT" -w '%{http_code}' "$URL$p")
  if [ "$c" = "404" ] || [ "$c" = "403" ] || [ "$c" = "410" ]; then echo "notfound"; return; fi
  if [ "$BASELINE" = "unavailable" ]; then echo "differs|$c|$(wc -c < "$tmpdir/p.html" | tr -d ' ')"; return; fi
  s=$(wc -c < "$tmpdir/p.html" | tr -d ' '); m=$(md5_of "$tmpdir/p.html")
  if [ "$c|$s|$m" = "$BASELINE" ]; then echo "soft404"; else echo "differs|$c|$s"; fi
}

# ---------- 2. 缓存环境前提 ----------
log "检查缓存环境 ..."
hdrs=$(curl -s -o /dev/null -D - -m "$TIMEOUT" "$URL/")
cc=$(echo "$hdrs" | grep -i "^Cache-Control:" | head -1 | tr -d '\r')
vary=$(echo "$hdrs" | grep -i "^Vary:" | tr -d '\r' | paste -sd';' -)
public_cache="no"
echo "$cc" | grep -qiE "max-age=[1-9]|s-maxage=[1-9]|public" && public_cache="yes"
vary_empty="no"
echo "$hdrs" | grep -qiE "^Vary: *," && vary_empty="yes"

# ---------- 3. 逐头反射探测（每个头独立 + 独特参数隔离缓存） ----------
log "逐头反射探测 ..."
declare -a REFLECT_HITS=()
for h in "${PROBE_HEADERS[@]}"; do
  r=$(rnd)
  body=$(curl -s -m "$TIMEOUT" -o "$tmpdir/b.html" -D "$tmpdir/h.txt" \
    -H "$h: $TEST_VAL" "$URL/?${r}$(echo "$h" | tr -d 'X-')=1")
  n=0
  if [ -f "$tmpdir/b.html" ]; then n=$(grep -c "wcp-test" "$tmpdir/b.html" 2>/dev/null || true); fi
  m=$(grep -ci "wcp-test" "$tmpdir/h.txt" 2>/dev/null || true)
  n=${n:-0}; m=${m:-0}
  if [ "${n:-0}" -gt 0 ] 2>/dev/null || [ "${m:-0}" -gt 0 ] 2>/dev/null; then
    REFLECT_HITS+=("$h(body=$n,header=$m)")
    log "❌ $h 出现反射"
  else
    log "✅ $h 无反射"
  fi
done

# ---------- 4. 重定向投毒面 ----------
log "探测重定向场景 ..."
redir_result="no-redirect-found"
for p in "${REDIR_PROBE_PATHS[@]}"; do
  hdrs=$(curl -s -o /dev/null -D - -m "$TIMEOUT" -H "X-Forwarded-Host: $REDIR_VAL" "$URL$p")
  code=$(echo "$hdrs" | head -1 | awk '{print $2}')
  case "$code" in
    301|302|307|308)
      loc=$(echo "$hdrs" | grep -i "^Location:" | head -1 | tr -d '\r' | awk '{print $2}')
      case "$loc" in
        *wcp-redir*) redir_result="VULNERABLE ($p → $loc)" ;;
        http*)       redir_result="absolute-but-clean ($p → $loc)" ;;
        /*)          redir_result="relative ($p → $loc)" ;;
        *)           redir_result="other ($p → $loc)" ;;
      esac
      break
      ;;
  esac
done

# ---------- 5. 缓存污染确认（二次无头请求同 URL） ----------
log "确认缓存污染残留 ..."
r=$(rnd)
curl -s -m "$TIMEOUT" -o /dev/null -H "X-Forwarded-Host: $TEST_VAL" "$URL/?${r}XForwardedHost=1"
body2=$(curl -s -m "$TIMEOUT" "$URL/?${r}XForwardedHost=1")
poisoned=$(echo "$body2" | grep -c "wcp-test" || true)
poisoned=${poisoned:-0}

# ---------- 6. 生成报告 ----------
RISK="低"
[ "${#REFLECT_HITS[@]}" -gt 0 ] && RISK="高"
[ "$redir_result" = "VULNERABLE" ] && RISK="高"
if [ "$RISK" = "低" ] && [ "$public_cache" = "yes" ] && [ "$vary_empty" = "yes" ]; then RISK="中"; fi

report() {
  cat <<EOF
# WEB 缓存投毒无害化探测报告

- **目标**: $URL
- **时间**: $(date '+%F %T')
- **测试值**: ${TEST_VAL}（无害域名）/ ${REDIR_VAL}（重定向测试）
- **总体风险**: $RISK

## 1. 缓存环境前提

| 检查项 | 结果 | 说明 |
|---|---|---|
| soft-404 基线 | \`$BASELINE\` | 状态码\|响应体大小\|正文MD5 |
| 公共缓存 | $([ "$public_cache" = "yes" ] && echo "⚠️ 开启" || echo "✅ 未发现") | \`$cc\` |
| Vary 空值片段 | $([ "$vary_empty" = "yes" ] && echo "⚠️ 存在（缓存键异常）" || echo "✅ 正常") | \`$vary\` |

## 2. 请求头反射探测

| 请求头 | 结果 |
|---|---|
EOF
  for h in "${PROBE_HEADERS[@]}"; do
    hit="✅ 无反射"
    for x in "${REFLECT_HITS[@]:-}"; do
      [ "$x" = "$h"* ] && hit="❌ 反射命中 ${x#*:}"
    done
    echo "| \`$h\` | $hit |"
  done
  cat <<EOF

## 3. 重定向投毒面

- 结果: **$redir_result**
- 说明: \`Location\` 为绝对 URL 且受伪造 Host 控制时为高危；相对路径不受影响。

## 4. 缓存污染确认

- 二次请求残留测试值次数: **$poisoned**（>0 表示确认可投毒；max-age 内自愈）

## 5. 修复建议（若存在命中）

1. 反向代理层忽略/清洗 \`X-Forwarded-*\`、\`X-Original-*\` 等不可信头（nginx: 不将其传入 upstream，或 \`proxy_set_header\` 显式覆盖）；
2. 应用层禁止用这些头构造绝对 URL（Django: 谨慎使用 \`SECURE_PROXY_SSL_HEADER\`，使用相对路径重定向）；
3. 规范缓存键：将反射进响应的头加入缓存键（Vary），或对携带这些头的请求 \`proxy_cache_bypass\` + \`proxy_no_cache\`；
4. 修复 \`Vary\` 空值片段等缓存配置异常。

> 本报告为无害化探测结果，不构成完整渗透测试。确认可利用后建议由安全团队复核。
EOF
}

if [ -n "$OUT" ]; then
  report > "$OUT"
  log "报告已写入: $OUT"
  [ "$QUIET" = "1" ] || cat "$OUT"
else
  report
fi

# 退出码: 0=无命中, 1=存在高危命中（便于 cron/CI 判断）
if [ "${#REFLECT_HITS[@]}" -gt 0 ] || [ "$redir_result" = "VULNERABLE" ] || [ "$poisoned" -gt 0 ] 2>/dev/null; then
  exit 1
fi
exit 0
