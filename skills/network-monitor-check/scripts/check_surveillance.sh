#!/bin/bash
# 网络环境监控痕迹检测脚本（只读，不做任何修改）
# 用法: bash check_surveillance.sh [对比域名]
# 可选参数: 一个外部域名，用于检测 TLS 证书签发者是否被企业网关替换（默认 www.baidu.com）

TARGET_DOMAIN="${1:-www.baidu.com}"
ISSUER_KEYWORDS="" # 检测到证书签发者包含公司特征词时人工判断
OS="$(uname -s)"

RED='\033[0;31m'; YELLOW='\033[1;33m'; GREEN='\033[0;32m'; BOLD='\033[1m'; NC='\033[0m'
risks=0
warn()  { echo -e "${YELLOW}[警告]${NC} $1"; risks=$((risks+1)); }
alert() { echo -e "${RED}[高危]${NC} $1"; risks=$((risks+2)); }
info()  { echo -e "  $1"; }

echo "=========================================="
echo " 网络环境监控痕迹检测 ($(date '+%Y-%m-%d %H:%M'))"
echo " 操作系统: $OS"
echo "=========================================="

# ---------- 已知监控/上网行为管理软件特征词 ----------
KEYWORDS="sangfor|Sangfor|深信服|NetentSec|网康|nsfocus|NSFOCUS|imonitor|iMonitor|teramind|Teramind|activtrak|ActivTrak|hubstaff|Hubstaff|veriato|Veriato|spector|Spector|insightful|Insightful|workpuls|kickidler|Kickidler|clevercontrol|CleverControl|devicetrust|endpoint protector|dlpagent|DlpAgent|wavesys|IP-Guard|ipguard|天擎|tqclient|TQClient|esafenet|亿赛通|绿盾|monitask|Monitask|timedoctor|TimeDoctor|interguard|Interguard|奇安信|sentinelone|SentinelOne|crowdstrike|CrowdStrike|carbonblack|CarbonBlack|cylance|Cylance|\bedr\b|\bEDR\b|\bDLP\b"

# ========== 1. 管理描述文件 / MDM (macOS) ==========
echo ""
echo "--- 1. 设备管理 (MDM/描述文件) ---"
if [ "$OS" = "Darwin" ]; then
    if command -v profiles >/dev/null 2>&1; then
        mdm_out="$(profiles list 2>/dev/null)"
        if echo "$mdm_out" | grep -qi "com.apple.mdm\|MDMProfile"; then
            alert "检测到 MDM 管理描述文件——公司可远程管理该设备"
            info "$mdm_out"
        else
            echo -e "  ${GREEN}未发现 MDM 描述文件${NC}"
        fi
    fi
else
    # Linux: 扫描 systemd 服务单元中的监控/EDR 特征词
    if command -v systemctl >/dev/null 2>&1; then
        LINUX_SVC=$(systemctl list-unit-files --type=service 2>/dev/null | awk '{print $1}' | grep -Ei "$KEYWORDS")
        if [ -n "$LINUX_SVC" ]; then
            alert "检测到可疑管理/监控服务单元:"
            info "$LINUX_SVC"
        else
            echo -e "  ${GREEN}未发现常见 MDM/监控服务${NC}"
        fi
    else
        echo -e "  (无 systemctl，跳过服务扫描)"
    fi
fi

# ========== 2. 可疑进程 ==========
echo ""
echo "--- 2. 运行中的可疑进程 ---"
found_proc=0
if [ "$OS" = "Darwin" ]; then
    PROC_LIST="$(ps -axo pid=,comm= 2>/dev/null)"
else
    PROC_LIST="$(ps ax -o pid=,comm= 2>/dev/null)"
fi
while IFS= read -r line; do
    for kw in $(echo "$KEYWORDS" | tr '|' '\n'); do
        if echo "$line" | grep -q "$kw"; then
            found_proc=1
            alert "可疑进程: $line"
            break
        fi
    done
done <<< "$PROC_LIST"
[ "$found_proc" -eq 0 ] && echo -e "  ${GREEN}未发现已知监控软件进程（不代表绝对安全）${NC}"

# 拼写伪装检测: 系统进程名变体 (如 svch0st, exp1orer)
FAKE='svch0st|svchostt|exp1orer|iexplore2|csrss1|1sass|lsas[s]s'
echo "$PROC_LIST" | grep -Ei "$FAKE" | while read -r l; do
    [ -n "$l" ] && warn "疑似伪装系统名的进程: $l"
done

# ========== 3. 启动项/守护进程 ==========
echo ""
echo "--- 3. 启动项与守护进程 ---"
if [ "$OS" = "Darwin" ]; then
    for dir in /Library/LaunchDaemons /Library/LaunchAgents; do
        if [ -d "$dir" ]; then
            hits=$(grep -lEi "$KEYWORDS" "$dir"/*.plist 2>/dev/null)
            if [ -n "$hits" ]; then
                alert "$dir 中发现可疑启动项:"
                info "$hits"
            fi
        fi
    done
    echo -e "  ${GREEN}系统级启动项扫描完成${NC}"
else
    # Linux: systemd 服务文件 + rc.local + cron
    LSTART=0
    if command -v systemctl >/dev/null 2>&1; then
        for dir in /etc/systemd/system /usr/lib/systemd/system; do
            [ -d "$dir" ] || continue
            hits=$(grep -lEi "$KEYWORDS" "$dir"/*.service 2>/dev/null)
            if [ -n "$hits" ]; then
                LSTART=1
                alert "$dir 中发现可疑服务定义:"
                info "$hits"
            fi
        done
    fi
    for cf in /etc/rc.local /etc/crontab /var/spool/cron/crontabs/* /var/spool/cron/*; do
        [ -f "$cf" ] || continue
        hits=$(grep -Ei "$KEYWORDS" "$cf" 2>/dev/null)
        if [ -n "$hits" ]; then
            LSTART=1
            alert "$cf 中发现可疑计划任务:"
            info "$hits"
        fi
    done
    [ "$LSTART" -eq 0 ] && echo -e "  ${GREEN}启动项/计划任务扫描完成${NC}"
fi

# ========== 4. 系统信任的根证书 (重点!) ==========
echo ""
echo "--- 4. 企业根证书检测（TLS 解密审计的直接证据）---"
if [ "$OS" = "Darwin" ]; then
    # 列出 System.keychain (非系统自带根) 中非 Apple 的证书
    SYS_ROOTS="$(security find-certificate -a -p /Library/Keychains/System.keychain 2>/dev/null)"
    N=$(echo "$SYS_ROOTS" | grep -c "BEGIN CERTIFICATE")
    if [ "$N" -gt 0 ]; then
        warn "系统钥匙串存在 $N 张额外安装的证书，逐个检查签发者："
        TMPALL="$(mktemp)"
        echo "$SYS_ROOTS" > "$TMPALL"
        rm -f /tmp/nmc_cert_*.pem
        awk 'BEGIN{n=0}
/BEGIN CERTIFICATE/{n++; f=sprintf("/tmp/nmc_cert_%02d.pem", n)}
n>0{print > f}' "$TMPALL"
        for CF in /tmp/nmc_cert_*.pem; do
            [ -s "$CF" ] || { rm -f "$CF"; continue; }
            CN=$(openssl x509 -in "$CF" -noout -subject 2>/dev/null | grep "^subject=" | sed 's/.*CN *= *//;s/ \/.*//' | head -1)
            case "$CN" in
                com.apple*|*Apple*|*Root*|*Authority*|*Global*|*Certif*) info "$(basename $CF): $CN (公共/系统 CA，正常)";;
                "") info "$(basename $CF): (无法解析)";;
                *) alert "$(basename $CF): $CN ← 非公共 CA！若为公司名/网关设备名，HTTPS 流量正被解密审计";;
            esac
            rm -f "$CF"
        done
        rm -f "$TMPALL"
    else
        echo -e "  ${GREEN}系统钥匙串无额外证书${NC}"
    fi
else
    # Linux: 逐张解析 /usr/local/share/ca-certificates 和 /etc/pki 自定义证书
    CAFILES=$(find /usr/local/share/ca-certificates /etc/pki/ca-trust/source /etc/ssl/certs -maxdepth 1 -name "*.crt" -o -maxdepth 1 -name "*.pem" 2>/dev/null | grep -v ca-certificates.crt)
    if [ -n "$CAFILES" ]; then
        NCERT=$(echo "$CAFILES" | wc -l)
        warn "发现 $NCERT 张本地安装的 CA 证书，逐个检查签发者："
        while IFS= read -r cf; do
            CN=$(openssl x509 -in "$cf" -noout -subject 2>/dev/null | grep "^subject=" | sed 's/.*CN *= *//;s/ \/.*//' | head -1)
            case "$CN" in
                *Apple*|*Root*|*Authority*|*Global*|*Certif*|*CA*) info "$(basename $cf): $CN (常见 CA 命名，一般正常)";;
                "") info "$(basename $cf): (无法解析)";;
                *) alert "$(basename $cf): $CN ← 非常见 CA！若为公司名/网关设备名，HTTPS 流量正被解密审计";;
            esac
        done <<< "$CAFILES"
    else
        echo -e "  ${GREEN}无自定义 CA${NC}"
    fi
fi

# ========== 5. 当前 DNS 与代理 ==========
echo ""
echo "--- 5. DNS / 代理配置 ---"
if [ "$OS" = "Darwin" ]; then
    DNSLIST=$(scutil --dns 2>/dev/null | grep "nameserver\[" | awk '{print $3}' | sort -u)
    info "DNS 服务器: $(echo $DNSLIST | tr '\n' ' ')"
    GATEWAY=$(route -n get default 2>/dev/null | awk '/gateway/{print $2}')
    if [ -n "$GATEWAY" ] && echo "$DNSLIST" | grep -q "$GATEWAY"; then
        info "DNS 指向本地网关 ($GATEWAY) —— 网关为上网行为管理设备时，你的所有访问记录均可见"
    fi
    PROXY=$(scutil --proxy 2>/dev/null | grep -E "HTTPEnable|HTTPProxy|HTTPSEnable|HTTPSProxy|SOCKSEnable" | grep -E " : 1|Proxy :")
    if [ -n "$PROXY" ]; then
        warn "系统级代理已启用（常见于 Clash/Surge 等自装代理，也可能为企业策略）:"
        info "$PROXY"
    fi
else
    # Linux: resolv.conf DNS + 网关 + 环境变量代理
    DNSLIST=$(awk '/^nameserver/{print $2}' /etc/resolv.conf 2>/dev/null | sort -u)
    [ -n "$DNSLIST" ] && info "DNS 服务器: $(echo $DNSLIST | tr '\n' ' ')"
    GATEWAY=$(ip route show default 2>/dev/null | awk '{print $3}' | head -1)
    if [ -n "$GATEWAY" ] && echo "$DNSLIST" | grep -q "$GATEWAY"; then
        info "DNS 指向本地网关 ($GATEWAY) —— 网关为上网行为管理设备时，你的所有访问记录均可见"
    fi
    ENV_PROXY=$(env | grep -iE "^(http_proxy|https_proxy|all_proxy|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY)=" )
    ETC_PROXY=$(grep -iE "proxy" /etc/environment 2>/dev/null)
    if [ -n "$ENV_PROXY" ]; then
        warn "检测到代理环境变量（自装代理或企业强制配置）:"
        info "$ENV_PROXY"
    fi
    [ -n "$ETC_PROXY" ] && { info "/etc/environment 中的代理配置:"; info "$ETC_PROXY"; }
fi

# ========== 6. TLS 证书签发者实测 ==========
echo ""
echo "--- 6. 实测 HTTPS 证书签发者 (目标: $TARGET_DOMAIN) ---"
# 直连失败时的代理回退：macOS 用系统代理，Linux 用环境变量代理（curl 自动继承，无需处理）
PHOST=""; PPORT=""
if [ "$OS" = "Darwin" ]; then
    PHOST=$(scutil --proxy 2>/dev/null | awk '/HTTPSProxy/{print $3}')
    PPORT=$(scutil --proxy 2>/dev/null | awk '/HTTPSPort/{print $3}')
fi
get_issuer()
{
    local out
    out=$(curl -sv --max-time 10 -o /dev/null "https://$1" 2>&1 | grep -i "^* *issuer:")
    if [ -z "$out" ] && [ -n "$PHOST" ] && [ -n "$PPORT" ]; then
        out=$(curl -sv --max-time 10 --proxy "$PHOST:$PPORT" -o /dev/null "https://$1" 2>&1 | grep -i "^* *issuer:")
    fi
    echo "$out"
}
ISSUER=$(get_issuer "$TARGET_DOMAIN" | sed 's/[Ii]ssuer: *//;s/^* *//')
if [ -n "$ISSUER" ]; then
    info "签发者: $ISSUER"
    case "$ISSUER" in
        *DigiCert*|*Let*|*GlobalSign*|*Sectigo*|*GeoTrust*|*TrustAsia*|*GDCA*|*CFCA*|*vTrus*|*SSL.COM*|*Amazon*|*Google*|*Microsoft*|*Buypass*|*Izenpe*|*Entrust*)
            echo -e "  ${GREEN}公共 CA 签发，未见中间人解密迹象${NC}";;
        *)
            alert "证书由非公共 CA 签发：$ISSUER —— 强烈疑似企业网关做 TLS 解密（MITM）";;
    esac
else
    warn "无法完成 TLS 连接测试（网络受限或无外网），请稍后重试"
fi

# ========== 7. 已安装应用/软件包扫描 ==========
echo ""
echo "--- 7. 已安装应用/软件包扫描 ---"
if [ "$OS" = "Darwin" ]; then
    if [ -d /Applications ]; then
        APP_HITS=$(ls /Applications 2>/dev/null | grep -Ei "$KEYWORDS")
        if [ -n "$APP_HITS" ]; then
            alert "发现可疑应用:"
            info "$APP_HITS"
        else
            echo -e "  ${GREEN}应用目录未发现已知监控软件${NC}"
        fi
    fi
else
    if command -v dpkg >/dev/null 2>&1; then
        PKG_HITS=$(dpkg -l 2>/dev/null | awk '/^ii/{print $2}' | grep -Ei "$KEYWORDS")
    elif command -v rpm >/dev/null 2>&1; then
        PKG_HITS=$(rpm -qa 2>/dev/null | grep -Ei "$KEYWORDS")
    fi
    if [ -n "$PKG_HITS" ]; then
        alert "发现可疑软件包:"
        info "$PKG_HITS"
    else
        echo -e "  ${GREEN}软件包未发现已知监控软件${NC}"
    fi
    # /opt 目录扫描（企业软件常装在这里）
    if [ -d /opt ]; then
        OPT_HITS=$(ls /opt 2>/dev/null | grep -Ei "$KEYWORDS")
        [ -n "$OPT_HITS" ] && { alert "/opt 中发现可疑目录:"; info "$OPT_HITS"; }
    fi
fi

# ========== 汇总 ==========
echo ""
echo "=========================================="
if [ "$risks" -ge 4 ]; then
    echo -e "${RED}结论: 发现 $risks 个风险点，该环境很可能处于监控之下${NC}"
elif [ "$risks" -ge 1 ]; then
    echo -e "${YELLOW}结论: 发现 $risks 个可疑点，建议逐项人工核实${NC}"
else
    echo -e "${GREEN}结论: 自动化检查未发现监控痕迹${NC}"
fi
echo "注: 本脚本只读运行，未修改任何系统配置。"
echo "    监控软件通常也会记录本次检测行为本身。"
echo "=========================================="
