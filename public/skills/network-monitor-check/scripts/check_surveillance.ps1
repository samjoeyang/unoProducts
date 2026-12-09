# 网络环境监控痕迹检测脚本 - Windows 版（只读，不做任何修改）
# 用法: powershell -ExecutionPolicy Bypass -File check_surveillance.ps1 [测试域名]
# 建议: 右键"以管理员身份运行"PowerShell 后执行，可多查一项服务列表

param(
    [string]$TargetDomain = "www.baidu.com"
)

$ErrorActionPreference = "SilentlyContinue"
$script:risks = 0

function Warn([string]$msg) {
    Write-Host "[警告] $msg" -ForegroundColor Yellow
    $script:risks++
}
function Alert([string]$msg) {
    Write-Host "[高危] $msg" -ForegroundColor Red
    $script:risks += 2
}
function Info([string]$msg) {
    Write-Host "  $msg"
}
function Pass([string]$msg) {
    Write-Host "  [正常] $msg" -ForegroundColor Green
}

Write-Host "=========================================="
Write-Host " 网络环境监控痕迹检测 ($(Get-Date -Format 'yyyy-MM-dd HH:mm'))"
Write-Host " 操作系统: Windows"
Write-Host "=========================================="

# ---------- 已知监控/上网行为管理软件特征词（正则，不区分大小写） ----------
$Keywords = @(
    'sangfor', '深信服', 'NetentSec', '网康', 'nsfocus', 'imonitor', 'teramind',
    'activtrak', 'hubstaff', 'veriato', 'spector\w*', 'insightful', 'workpuls',
    'kickidler', 'clevercontrol', 'devicetrust', 'endpoint\s*protector', 'dlpagent',
    'ip[-_ ]?guard', '天擎', 'tqclient', 'esafenet', '亿赛通', '绿盾', 'monitask',
    'timedoctor', 'interguard', '奇安信', 'sentinelone', 'crowdstrike', 'carbonblack',
    'cylance', '\bedr\b', '\bDLP\b', '360ent', '360天擎', 'awesun', 'gotrk',
    'vysor', 'landesk', 'ivanti\w*agent'
) | Select-Object -Unique

function Test-KeywordMatch([string]$text) {
    foreach ($kw in $Keywords) {
        if ($text -match $kw) { return $true }
    }
    return $false
}

# ========== 1. 设备管理 (MDM/域加入) ==========
Write-Host ""
Write-Host "--- 1. 设备管理 (MDM/域加入) ---"
$dsreg = dsregcmd /status 2>$null | Select-String -Pattern "AzureAdJoined|DomainJoined|MDMUrl|EnterpriseJoined"
$domainJoined = ($dsreg | Select-String "DomainJoined\s*:\s*YES")
$mdmEnrolled  = ($dsreg | Select-String "MDMUrl\s*:\s*\S")
if ($domainJoined) {
    Alert "设备已加入公司域（Active Directory）——IT 管理员可通过组策略统一下发监控软件，本机很难逐一识别"
}
if ($mdmEnrolled) {
    Alert "设备已注册 MDM（Intune 等）——公司可远程管理、下发策略与软件"
    ($dsreg | Select-String "MDMUrl") | ForEach-Object { Info $_.Line.Trim() }
}
if (-not $domainJoined -and -not $mdmEnrolled) {
    Pass "未发现域加入或 MDM 注册"
}

# ========== 2. 运行中的可疑进程 ==========
Write-Host ""
Write-Host "--- 2. 运行中的可疑进程 ---"
$procs = Get-Process | Select-Object Id, ProcessName, Path
$found = $false
foreach ($p in $procs) {
    if (Test-KeywordMatch $p.ProcessName) {
        $found = $true
        Alert ("可疑进程: [{0}] {1}  路径: {2}" -f $p.Id, $p.ProcessName, $p.Path)
    }
}
if (-not $found) { Pass "未发现已知监控软件进程（不代表绝对安全）" }

# 拼写伪装检测
$fakeNames = 'svch0st|svchostt|exp1orer|csrss1|1sass|scvhost|cssrs'
foreach ($p in $procs) {
    if ($p.ProcessName -match $fakeNames) {
        Warn ("疑似伪装系统名的进程: [{0}] {1}  路径: {2}" -f $p.Id, $p.ProcessName, $p.Path)
    }
}

# ========== 3. 服务与自启动项 ==========
Write-Host ""
Write-Host "--- 3. 服务与自启动项 ---"
$susSvcs = Get-Service | Where-Object { (Test-KeywordMatch $_.Name) -or (Test-KeywordMatch $_.DisplayName) }
if ($susSvcs) {
    Alert "发现可疑服务:"
    $susSvcs | ForEach-Object { Info ("{0} ({1}) - {2}" -f $_.Name, $_.DisplayName, $_.Status) }
} else {
    Pass "服务列表未发现已知监控软件"
}

# Run 注册表自启动
$runKeys = @(
    'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run',
    'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run',
    'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run'
)
foreach ($rk in $runKeys) {
    $props = Get-ItemProperty -Path $rk -ErrorAction SilentlyContinue
    if ($props) {
        $props.PSObject.Properties | Where-Object { $_.Name -notmatch '^PS' } | ForEach-Object {
            if (Test-KeywordMatch "$($_.Name) $($_.Value)") {
                Alert ("注册表自启动 ($rk): {0} = {1}" -f $_.Name, $_.Value)
            }
        }
    }
}

# 启动文件夹
$startupDirs = @(
    "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Startup",
    "$env:ProgramData\Microsoft\Windows\Start Menu\Programs\Startup"
)
foreach ($sd in $startupDirs) {
    Get-ChildItem $sd -ErrorAction SilentlyContinue | ForEach-Object {
        if (Test-KeywordMatch $_.Name) { Alert ("启动文件夹项: " + $_.FullName) }
    }
}
Pass "启动项扫描完成"

# ========== 4. 受信任的根证书 (重点!) ==========
Write-Host ""
Write-Host "--- 4. 企业根证书检测（TLS 解密审计的直接证据）---"
# 公共 CA 白名单（部分常见项）
$publicCA = 'DigiCert|GlobalSign|Sectigo|COMODO|Let''s Encrypt|ISRG|GeoTrust|Thawte|Entrust|GoDaddy|Microsoft|Amazon|Google Trust|GTS|Baltimore|Starfield|TrustAsia|CFCA|GDCA|vTrus|SSL\.COM|Buypass|IdenTrust|Certum|QuoVadis|Hongkong Post|Chunghwa|SwissSign|T-Systems|Telekom|Verizon|AffirmTrust|Network Solutions|VeriSign|Symantec|RSA|USERTrust|AddTrust|AAA Certificate|Hotspot|Hellenic|KISA|NetLock|Certsign|Actalis|FNMT|Staat der|e-tugra|HISAB|Security Communication|Wells Fargo|Visa|TÜRKTRUST|Chambers of Commerce|Autoridad|Government|Certification Authority|Root CA|Class \d'

$roots = @()
foreach ($store in @('Cert:\LocalMachine\Root', 'Cert:\CurrentUser\Root')) {
    $roots += Get-ChildItem $store -ErrorAction SilentlyContinue
}
$roots = $roots | Sort-Object Thumbprint -Unique
$extra = 0
foreach ($c in $roots) {
    $subj = $c.Subject
    if ($subj -match $publicCA) { continue }
    $extra++
    if (Test-KeywordMatch $subj) {
        Alert ("企业监控证书: {0} ← 签发者含监控软件特征词，HTTPS 流量正被解密审计" -f $subj)
    } else {
        Warn ("非白名单根证书: {0} (有效期至 {1}) —— 若为公司名/网关设备名，HTTPS 流量正被解密审计" -f $subj, $c.NotAfter.ToString('yyyy-MM-dd'))
    }
}
if ($extra -eq 0) { Pass "根证书存储未发现可疑的非公共 CA" }

# ========== 5. DNS / 代理配置 ==========
Write-Host ""
Write-Host "--- 5. DNS / 代理配置 ---"
$dnsServers = (Get-DnsClientServerAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.ServerAddresses } | Select-Object -ExpandProperty ServerAddresses -Unique)
if ($dnsServers) {
    Info ("DNS 服务器: " + ($dnsServers -join ', '))
    $gw = (Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue |
        Sort-Object RouteMetric | Select-Object -First 1 -ExpandProperty NextHop)
    if ($gw -and ($dnsServers -contains $gw)) {
        Info ("DNS 指向本地网关 ($gw) —— 网关为上网行为管理设备时，你的所有访问记录均可见")
    }
}

# 系统代理 (WinINET)
$proxyReg = Get-ItemProperty 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Internet Settings'
if ($proxyReg.ProxyEnable -eq 1) {
    Warn ("系统代理已启用: $($proxyReg.ProxyServer)")
    if ($proxyReg.ProxyServer -match '127\.0\.0\.1|localhost') {
        Info "代理指向本机 —— 多为自装 Clash/Surge 等工具；若非本人安装则需警惕"
    }
} else {
    Pass "系统代理未启用"
}

# WPAD 自动发现代理
$wpad = Get-ItemProperty 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Internet Settings' -ErrorAction SilentlyContinue
if ($wpad.AutoConfigProxy) {
    Warn ("自动代理配置 (WPAD/PAC): $($wpad.AutoConfigProxy)")
}

# ========== 6. TLS 证书签发者实测 ==========
Write-Host ""
Write-Host "--- 6. 实测 HTTPS 证书签发者 (目标: $TargetDomain) ---"
try {
    $tcp = New-Object Net.Sockets.TcpClient($TargetDomain, 443)
    $tcp.ReceiveTimeout = 10000; $tcp.SendTimeout = 10000
    $ssl = New-Object Net.Security.SslStream($tcp.GetStream(), $false, { $true })
    $ssl.AuthenticateAsClient($TargetDomain)
    $cert = New-Object Security.Cryptography.X509Certificates.X509Certificate2($ssl.RemoteCertificate)
    $issuer = $cert.Issuer
    Info ("签发者: $issuer")
    if ($issuer -match $publicCA) {
        Pass "公共 CA 签发，未见中间人解密迹象"
    } else {
        Alert "证书由非公共 CA 签发：$issuer —— 强烈疑似企业网关做 TLS 解密（MITM）"
    }
    $ssl.Dispose(); $tcp.Close()
} catch {
    Warn "无法完成 TLS 连接测试（网络受限或无外网）：$($_.Exception.Message)"
}

# ========== 7. 已安装程序扫描 ==========
Write-Host ""
Write-Host "--- 7. 已安装程序扫描 ---"
$uninstallKeys = @(
    'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
)
$apps = Get-ItemProperty $uninstallKeys -ErrorAction SilentlyContinue |
    Where-Object { $_.DisplayName } | Select-Object DisplayName, Publisher -Unique
$foundApps = $apps | Where-Object { (Test-KeywordMatch $_.DisplayName) -or (Test-KeywordMatch $_.Publisher) }
if ($foundApps) {
    Alert "发现可疑已安装程序:"
    $foundApps | ForEach-Object { Info ("{0}  (发布者: {1})" -f $_.DisplayName, $_.Publisher) }
} else {
    Pass "已安装程序未发现已知监控软件"
}

# ========== 汇总 ==========
Write-Host ""
Write-Host "=========================================="
if ($script:risks -ge 4) {
    Write-Host "结论: 发现 $($script:risks) 个风险点，该环境很可能处于监控之下" -ForegroundColor Red
} elseif ($script:risks -ge 1) {
    Write-Host "结论: 发现 $($script:risks) 个可疑点，建议逐项人工核实" -ForegroundColor Yellow
} else {
    Write-Host "结论: 自动化检查未发现监控痕迹" -ForegroundColor Green
}
Write-Host "注: 本脚本只读运行，未修改任何系统配置。"
Write-Host "    监控软件通常也会记录本次检测行为本身。"
Write-Host "=========================================="
