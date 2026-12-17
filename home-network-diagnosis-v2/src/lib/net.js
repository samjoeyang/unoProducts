/* 纯诊断逻辑：无 React、无 DOM 依赖，便于复用与测试。
 * 数据来源均为浏览器侧公开探测；不扫描局域网其他主机，不触碰他人资产。 */

/* 数据色只保留 3 个（青绿 / 琥珀 / 红），其余为章节氛围色 */
export const ENDPOINTS = [
  { name: '百度', url: 'https://www.baidu.com', color: '#35d0b0' },
  { name: '淘宝', url: 'https://www.taobao.com', color: '#ff9f68' },
  { name: '腾讯', url: 'https://www.qq.com', color: '#ff5f6d' },
  { name: 'BootCDN', url: 'https://cdn.bootcdn.net', color: '#35d0b0' },
  { name: '哔哩哔哩', url: 'https://www.bilibili.com/favicon.ico', color: '#ff9f68' },
  { name: '抖音', url: 'https://www.douyin.com/favicon.ico', color: '#ff5f6d' }
];

export const ROUNDS = 20;
export const MON_ROUNDS = 8;
export const TIMEOUT = 2500;
export const JITTER_THRESH = 25;
export const HISTORY_MAX = 120;

/* 浏览器无法读取系统代理 / 路由表 / Wi-Fi 射频指标。
 * 这些字段由专家提供命令，用户回贴后手动录入；不伪造探测结果。 */
export const emptyLink = () => ({
  rssi: '', noise: '', channel: '', width: '',
  gwAvg: '', gwMax: '', pubAvg: '', pubMax: '', directAvg: '', directMax: '',
  dns223: '', dns119: '', dns114: '',
  proxyOn: false, tunOn: false, fakeIpOn: false,
  gwLoadDelta: ''
});

export const numOrNull = (v) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : null;
};

export function tunnelSlow(link) {
  const pub = numOrNull(link?.pubAvg), direct = numOrNull(link?.directAvg);
  const pubMax = numOrNull(link?.pubMax), directMax = numOrNull(link?.directMax);
  if (pub == null || direct == null) return false;
  return pub > direct * 1.4 || (pubMax != null && directMax != null && pubMax - directMax > 30);
}

/* ---------- 基础探测 ---------- */
export async function probe(url, timeout = TIMEOUT) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  const t0 = performance.now();
  try {
    await fetch(url, { method: 'GET', mode: 'no-cors', cache: 'no-store', signal: ctrl.signal });
    return { ok: true, rtt: performance.now() - t0 };
  } catch {
    return { ok: false, rtt: timeout };
  } finally {
    clearTimeout(timer);
  }
}

export function stats(arr) {
  const ok = arr.filter(x => x < TIMEOUT);
  if (!ok.length) return { avg: 0, min: 0, max: 0, jit: 0, loss: 100, samples: arr.length };
  const avg = ok.reduce((a, b) => a + b, 0) / ok.length;
  let jit = 0;
  for (let i = 1; i < ok.length; i++) jit += Math.abs(ok[i] - ok[i - 1]);
  jit = ok.length > 1 ? jit / (ok.length - 1) : 0;
  return {
    avg,
    min: Math.min(...ok),
    max: Math.max(...ok),
    jit,
    loss: ((arr.length - ok.length) / arr.length) * 100,
    samples: arr.length
  };
}

export async function runProbeRounds(hist, rounds, onProgress) {
  for (let r = 0; r < rounds; r++) {
    const res = await Promise.all(ENDPOINTS.map(e => probe(e.url)));
    ENDPOINTS.forEach((e, i) => {
      hist[e.name].push(res[i].ok ? res[i].rtt : TIMEOUT);
      if (hist[e.name].length > HISTORY_MAX) hist[e.name].shift();
    });
    if (onProgress) onProgress(r + 1, rounds);
  }
  const results = {};
  ENDPOINTS.forEach(e => { results[e.name] = stats(hist[e.name]); });
  return results;
}

export function createHist() {
  const hist = {};
  ENDPOINTS.forEach(e => { hist[e.name] = []; });
  return hist;
}

/* 同步抖动：多个不同远端在同一轮同时尖峰 → 瓶颈在本地/路由器 */
export function syncAnalysis(hist) {
  const names = ENDPOINTS.map(e => e.name);
  const lens = names.map(n => hist[n].length);
  const n = Math.min(...lens);
  if (!n || n < 5) return { ok: false, ratio: 0, syncRounds: 0, totalRounds: n };
  const baselines = names.map(nm => {
    const v = hist[nm].filter(x => x < TIMEOUT);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : TIMEOUT;
  });
  let syncRounds = 0;
  for (let r = 0; r < n; r++) {
    let spiked = 0;
    names.forEach((nm, i) => {
      const v = hist[nm][r];
      if (v >= TIMEOUT || v > baselines[i] + 40) spiked++;
    });
    if (spiked >= 2) syncRounds++;
  }
  return { ok: true, ratio: syncRounds / n, syncRounds, totalRounds: n };
}

/* ---------- DNS 泄漏：随机子域 → 权威侧观察解析器出口 ---------- */
const DNS_LEAK_TIMEOUT = 6000;
const PUBLIC_DNS_RE = /google|cloudflare|quad9|opendns|cisco|adguard|nextdns|mullvad|dns4eu|control d|dnspod|tencent|alibaba|aliyun|baidu|114dns/i;

function dnsRandom(len) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(len);
  if (globalThis.crypto && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < len; i++) bytes[i] = Math.floor(Math.random() * 36);
  let s = '';
  for (let i = 0; i < len; i++) s += alphabet[bytes[i] % 36];
  return s;
}

function isIpLiteral(s) {
  if (typeof s !== 'string' || !s) return false;
  if (s.includes(':')) return /^[0-9a-fA-F:.%]+$/.test(s);
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(s) && s.split('.').every(x => +x <= 255);
}

async function fetchJsonTimed(url, ms = DNS_LEAK_TIMEOUT) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { cache: 'no-store', signal: ctrl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function geoIp(ip) {
  if (!ip) return null;
  try {
    const d = await fetchJsonTimed('https://ipwho.is/' + encodeURIComponent(ip), 5000);
    if (!d || d.success === false) return null;
    return { country: d.country_code || '', isp: (d.connection && d.connection.isp) || '' };
  } catch {
    return null;
  }
}

export async function queryDnsLeak() {
  const jobs = [
    (async () => {
      const data = await fetchJsonTimed('https://' + dnsRandom(12) + '.dns4.browserleaks.net/');
      return Object.entries(data || {})
        .filter(([ip, meta]) => isIpLiteral(ip) && Array.isArray(meta))
        .map(([ip, meta]) => ({ ip, country: meta[0] || '', isp: meta[2] || meta[1] || '' }));
    })(),
    (async () => {
      const data = await fetchJsonTimed('https://' + dnsRandom(40) + '-1.ipleak.net/dnsdetection/');
      const pairs = Object.entries((data && data.ip) || {}).filter(([ip]) => isIpLiteral(ip));
      pairs.sort((a, b) => (Number(b[1]) || 0) - (Number(a[1]) || 0));
      return pairs.slice(0, 8).map(([ip]) => ({ ip, country: '', isp: '' }));
    })()
  ];
  const settled = await Promise.allSettled(jobs);
  const resolvers = [];
  const sources = [];
  settled.forEach((s, idx) => {
    if (s.status !== 'fulfilled' || !s.value.length) return;
    sources.push(idx === 0 ? 'BrowserLeaks' : 'IPLeak');
    s.value.forEach(r => {
      const old = resolvers.find(x => x.ip === r.ip);
      if (old) {
        if (!old.isp && r.isp) { old.isp = r.isp; old.country = r.country; }
        return;
      }
      resolvers.push(r);
    });
  });
  // 归属未知不等于泄漏：对缺失归属的解析器补全 ipwho.is 查询
  const needGeo = resolvers.filter(r => !r.country && !r.isp);
  if (needGeo.length) {
    await Promise.all(needGeo.map(async r => {
      const g = await geoIp(r.ip);
      if (g) { r.country = g.country; r.isp = g.isp; }
    }));
  }
  return {
    resolvers,
    sources,
    error: resolvers.length ? null : '两个检测源均不可用（可能被 DoH / 代理 / 防火墙拦截）'
  };
}

export function verdictDnsLeak(data, exitGeo) {
  if (!data || !data.resolvers.length) {
    return { status: 'fail', labelKey: 'dns.fail', tone: 'bad', detailKey: 'dns.failDetail', suspects: [] };
  }
  if (!exitGeo) {
    return { status: 'info', labelKey: 'dns.identified', tone: 'ok', detailKey: 'dns.noExitGeo', suspects: [] };
  }
  const suspects = data.resolvers.filter(r => {
    if (!r.country && !r.isp) return false;
    const a = (r.isp || '').toLowerCase();
    const b = (exitGeo.isp || '').toLowerCase();
    const sameCountry = !!(r.country && exitGeo.country && r.country === exitGeo.country);
    const sameIsp = !!(a && b && (a.includes(b) || b.includes(a)));
    return !sameCountry && !sameIsp && !PUBLIC_DNS_RE.test(a);
  });
  if (suspects.length) {
    return { status: 'leak', labelKey: 'dns.leak', tone: 'bad', detailKey: 'dns.leakDetail', suspects };
  }
  if (data.resolvers.every(r => !r.country && !r.isp)) {
    return { status: 'info', labelKey: 'dns.partial', tone: 'warn', detailKey: 'dns.partialDetail', suspects: [] };
  }
  return { status: 'ok', labelKey: 'dns.ok', tone: 'ok', detailKey: 'dns.okDetail', suspects: [] };
}

/* ---------- WebRTC / NAT ---------- */
function collectCandidates(stunUrl, timeout) {
  return new Promise(resolve => {
    const pub = new Set(), loc = new Set();
    let pc;
    try {
      pc = new RTCPeerConnection({ iceServers: [{ urls: stunUrl }] });
    } catch {
      resolve({ pub: [], loc: [] });
      return;
    }
    pc.createDataChannel('x');
    pc.onicecandidate = e => {
      if (!e.candidate) return;
      const m = e.candidate.candidate.match(/(\d+\.\d+\.\d+\.\d+)/);
      if (!m) return;
      const ip = m[1];
      const privateIp = ip.startsWith('192.168.') || ip.startsWith('10.') ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(ip) || ip.startsWith('169.254.') ||
        ip === '127.0.0.1';
      (privateIp ? loc : pub).add(ip);
    };
    pc.createOffer().then(o => pc.setLocalDescription(o)).catch(() => {});
    setTimeout(() => {
      try { pc.close(); } catch { /* ignore */ }
      resolve({ pub: [...pub], loc: [...loc] });
    }, timeout);
  });
}

export function stunPublic(stunUrl) {
  return new Promise(resolve => {
    let pc;
    try {
      pc = new RTCPeerConnection({ iceServers: [{ urls: stunUrl }] });
    } catch {
      resolve(null);
      return;
    }
    pc.createDataChannel('x');
    let addr = null;
    pc.onicecandidate = e => {
      if (!e.candidate) return;
      const c = e.candidate.candidate;
      const m = c.match(/(\d+\.\d+\.\d+\.\d+):(\d+)/);
      const t = c.match(/typ (\w+)/);
      if (m && t && t[1] === 'srflx') addr = m[1] + ':' + m[2];
    };
    pc.createOffer().then(o => pc.setLocalDescription(o)).catch(() => {});
    setTimeout(() => {
      try { pc.close(); } catch { /* ignore */ }
      resolve(addr);
    }, 3000);
  });
}

export async function runWebRTC() {
  const gathered = await collectCandidates('stun:stun.l.google.com:19302', 4000);
  const a1 = await stunPublic('stun:stun.l.google.com:19302');
  const a2 = await stunPublic('stun:stun.cloudflare.com:3478');
  let natKey = 'nat.unknown';
  if (a1 && a2) natKey = a1 === a2 ? 'nat.cone' : 'nat.symmetric';
  else if (a1 || a2) natKey = 'nat.detected';
  return { pub: gathered.pub, loc: gathered.loc, natKey, leak: gathered.pub.length > 0 };
}

/* ---------- 独立检测项 ---------- */
export async function runIp() {
  async function getText(u) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    try {
      const r = await fetch(u, { cache: 'no-store', signal: ctrl.signal });
      return (await r.text()).trim();
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  const [ipv4, ipv6] = await Promise.all([
    getText('https://ipv4.icanhazip.com'),
    getText('https://ipv6.icanhazip.com')
  ]);
  return { ipv4, ipv6 };
}

export async function runDns() {
  const times = [];
  for (const d of ['www.baidu.com', 'www.taobao.com']) {
    for (let k = 0; k < 2; k++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 3000);
      const t0 = performance.now();
      try {
        await fetch('https://' + d, {
          mode: 'no-cors',
          cache: k === 0 ? 'no-store' : 'force-cache',
          signal: ctrl.signal
        });
        if (k === 0) times.push(performance.now() - t0);
      } catch { /* ignore */ } finally {
        clearTimeout(timer);
      }
    }
  }
  return times.length ? { avg: times.reduce((a, b) => a + b, 0) / times.length } : null;
}

export async function runSecurity() {
  let doh = false;
  try {
    const r = await fetch('https://1.1.1.1/dns-query?name=example.com&type=A', {
      headers: { Accept: 'application/dns-json' },
      signal: AbortSignal.timeout(4000)
    });
    doh = r.ok;
  } catch { /* ignore */ }
  let mixed = 0;
  try {
    mixed = performance.getEntriesByType('resource').filter(r => r.name && r.name.startsWith('http://')).length;
  } catch { /* ignore */ }
  return { secure: !!(window.isSecureContext && location.protocol === 'https:'), mixed, doh };
}

export async function runLocalScan() {
  const PORTS = [
    [22, 'SSH'], [80, 'HTTP'], [443, 'HTTPS'], [3306, 'MySQL'], [5432, 'PostgreSQL'],
    [6379, 'Redis'], [8080, 'HTTP-Alt'], [8443, 'HTTPS-Alt'], [9200, 'Elasticsearch'],
    [27017, 'MongoDB'], [3389, 'RDP'], [5900, 'VNC'], [8888, 'Jupyter'],
    [3000, 'Dev'], [5000, 'Flask'], [8000, 'HTTP']
  ];
  const DANGEROUS = new Set([3306, 5432, 6379, 9200, 27017, 3389, 5900, 8888]);
  const open = [], danger = [];
  await Promise.all(PORTS.map(async ([port, name]) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1200);
    try {
      await fetch('http://127.0.0.1:' + port, { mode: 'no-cors', cache: 'no-store', signal: ctrl.signal });
      const label = name + '(' + port + ')';
      open.push(label);
      if (DANGEROUS.has(port)) danger.push(label);
    } catch { /* ignore */ } finally {
      clearTimeout(timer);
    }
  }));
  return { open: open.sort(), danger: danger.sort() };
}

export async function runSpeed(onStage) {
  const out = { dl: null, ul: null };
  try {
    if (onStage) onStage('dl');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    const t0 = performance.now();
    const res = await fetch('https://speed.cloudflare.com/__down?bytes=20000000', { cache: 'no-store', signal: ctrl.signal });
    const buf = await res.arrayBuffer();
    clearTimeout(timer);
    out.dl = ((buf.byteLength * 8) / ((performance.now() - t0) / 1000)) / 1e6;
  } catch { out.dl = null; }
  try {
    if (onStage) onStage('ul');
    const size = 5000000;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    const t0 = performance.now();
    await fetch('https://speed.cloudflare.com/__up?bytes=' + size, {
      method: 'POST',
      body: new Blob([new Uint8Array(size)]),
      cache: 'no-store',
      signal: ctrl.signal
    });
    clearTimeout(timer);
    out.ul = ((size * 8) / ((performance.now() - t0) / 1000)) / 1e6;
  } catch { out.ul = null; }
  return out;
}

export async function runBufferbloat(onStage) {
  const targets = ['https://www.baidu.com', 'https://www.taobao.com', 'https://www.qq.com'];
  async function idleLatency() {
    const r = await Promise.all(targets.map(u => probe(u)));
    const ok = r.filter(x => x.ok);
    return ok.length ? ok.reduce((a, b) => a + b.rtt, 0) / ok.length : TIMEOUT;
  }
  if (onStage) onStage('idle');
  let idleSum = 0, idleN = 0;
  for (let i = 0; i < 6; i++) {
    const v = await idleLatency();
    if (v < TIMEOUT) { idleSum += v; idleN++; }
  }
  const idle = idleN ? idleSum / idleN : TIMEOUT;
  if (onStage) onStage('load');
  let loadedSum = 0, loadedN = 0;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 35000);
    const res = await fetch('https://speed.cloudflare.com/__down?bytes=60000000', { cache: 'no-store', signal: ctrl.signal });
    const reader = res.body.getReader();
    while (true) {
      const { done } = await reader.read();
      if (done) break;
      const v = await idleLatency();
      if (v < TIMEOUT) { loadedSum += v; loadedN++; }
    }
    clearTimeout(timer);
  } catch {
    return null;
  }
  if (!loadedN) return null;
  const loaded = loadedSum / loadedN;
  const delta = loaded - idle;
  const grade = delta < 30 ? 'A' : delta < 60 ? 'B' : delta < 120 ? 'C' : delta < 200 ? 'D' : 'F';
  return { idle, loaded, delta, grade };
}

export async function clashProbe(base) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3000);
  const out = { reachable: false, version: null, proxiesOpen: false, needsAuth: false, errKey: null };
  try {
    const vRes = await fetch(base + '/version', { mode: 'cors', cache: 'no-store', signal: ctrl.signal });
    out.reachable = true;
    if (vRes.ok) {
      try { out.version = (await vRes.json()).version || '?'; } catch { /* ignore */ }
    }
    const pRes = await fetch(base + '/proxies', { mode: 'cors', cache: 'no-store', signal: ctrl.signal });
    if (pRes.ok) out.proxiesOpen = true;
    else if (pRes.status === 401 || pRes.status === 403) out.needsAuth = true;
  } catch (e) {
    out.errKey = e.name === 'AbortError' ? 'clash.timeout' : 'clash.failed';
  } finally {
    clearTimeout(timer);
  }
  return out;
}

/* ---------- 评分与结论 ---------- */
export function computeScore(data) {
  const rs = Object.values(data.results || {});
  if (!rs.length) return null;
  const avgAll = rs.reduce((a, s) => a + s.avg, 0) / rs.length;
  const jitAll = rs.reduce((a, s) => a + s.jit, 0) / rs.length;
  const lossAll = rs.reduce((a, s) => a + s.loss, 0) / rs.length;
  let score = 100;
  score -= Math.max(0, avgAll - 30) * 0.4;
  score -= Math.max(0, jitAll - 10) * 0.8;
  score -= lossAll * 1.5;
  const dl = data.speed?.dl || 0;
  if (dl && dl < 10) score -= 15;
  else if (dl && dl < 30) score -= 5;
  if (data.bb) {
    if (data.bb.grade === 'F') score -= 15;
    else if (data.bb.grade === 'D') score -= 10;
    else if (data.bb.grade === 'C') score -= 5;
  }
  if (data.sec && (!data.sec.secure || data.sec.mixed > 0)) score -= 3;
  if (data.dnsLeak?.verdict?.status === 'leak') score -= 3;
  const L = data.link || emptyLink();
  if (L.proxyOn || L.tunOn || L.fakeIpOn) score -= 15;
  if (tunnelSlow(L)) score -= 10;
  const rssi = numOrNull(L.rssi), noise = numOrNull(L.noise);
  if (rssi != null && noise != null && (rssi < -70 || rssi - noise < 20)) score -= 8;
  if ((numOrNull(L.gwLoadDelta) ?? 0) >= 30) score -= 5;
  return { score: Math.max(0, Math.round(score)), avgAll, jitAll, lossAll };
}

export function buildFindings(data) {
  const sc = computeScore(data);
  const sa = syncAnalysis(data.hist || createHist());
  if (!sc) return [];
  const items = [];
  let level = 3;
  const { avgAll: avg, jitAll: jit, lossAll: loss } = sc;
  const dl = data.speed?.dl || 0;
  const ul = data.speed?.ul || 0;
  const L = data.link || emptyLink();

  if (L.proxyOn || L.tunOn || L.fakeIpOn) {
    items.push({ level: 1, key: 'find.proxyHijack', params: {} });
    level = 1;
  }
  if (tunnelSlow(L)) {
    items.push({ level: 1, key: 'find.pathTunnel', params: {
      pub: numOrNull(L.pubAvg)?.toFixed(1) ?? '--',
      direct: numOrNull(L.directAvg)?.toFixed(1) ?? '--'
    } });
    level = 1;
  }
  const rssi = numOrNull(L.rssi), noise = numOrNull(L.noise);
  if (rssi != null && noise != null && (rssi < -70 || rssi - noise < 20)) {
    items.push({ level: 2, key: 'find.weakWifi', params: { rssi: rssi.toFixed(0), snr: (rssi - noise).toFixed(0) } });
    level = Math.min(level, 2);
  }
  const slowDns = [['dnsAli', L.dns223], ['dnspod', L.dns119], ['dns114', L.dns114]]
    .filter(([, v]) => (numOrNull(v) ?? 0) >= 100)
    .map(([k]) => k);
  if (slowDns.length) {
    items.push({ level: 2, key: 'find.dnsSlow', params: { list: slowDns.join(' / ') } });
    level = Math.min(level, 2);
  }
  if ((numOrNull(L.gwLoadDelta) ?? 0) >= 30) {
    items.push({ level: 2, key: 'find.localQueue', params: { delta: numOrNull(L.gwLoadDelta).toFixed(0) } });
    level = Math.min(level, 2);
  }

  if (dl && ul && dl < ul) {
    items.push({ level: 1, key: 'find.speedAnomaly', params: { dl: dl.toFixed(1), ul: ul.toFixed(1) } });
    level = 1;
  }
  if (loss > 2) {
    items.push({ level: 1, key: 'find.loss', params: { timeout: TIMEOUT } });
    level = 1;
  }
  if (sa.ok && sa.ratio > 0.25) {
    items.push({ level: 1, key: 'find.syncJitter', params: { ratio: (sa.ratio * 100).toFixed(0) } });
    level = 1;
  } else if (jit > JITTER_THRESH) {
    items.push({ level: 2, key: 'find.jitter', params: { jit: jit.toFixed(0) } });
    level = Math.min(level, 2);
  }
  if (avg > 80) {
    items.push({ level: 2, key: 'find.latency', params: { avg: avg.toFixed(0) } });
    level = Math.min(level, 2);
  }
  if (dl && dl < 10) {
    items.push({ level: 2, key: 'find.lowSpeed', params: { dl: dl.toFixed(1) } });
    level = Math.min(level, 2);
  }
  if (!data.ip?.ipv6) items.push({ level: 3, key: 'find.ipv6' });
  if (data.bb) {
    if (data.bb.grade === 'F' || data.bb.grade === 'D') {
      items.push({
        level: 1, key: 'find.bbSevere',
        params: { idle: data.bb.idle.toFixed(0), loaded: data.bb.loaded.toFixed(0) }
      });
      level = 1;
    } else if (data.bb.grade === 'C') {
      items.push({ level: 2, key: 'find.bbMild', params: { delta: data.bb.delta.toFixed(0) } });
      level = Math.min(level, 2);
    }
  }
  if (data.local?.danger?.length) {
    items.push({ level: 1, key: 'find.localDanger', params: { list: data.local.danger.join('、') } });
    level = 1;
  }
  if (data.sec && !data.sec.secure) {
    items.push({ level: 2, key: 'find.insecure' });
    level = Math.min(level, 2);
  }
  if (data.sec && data.sec.mixed > 0) {
    items.push({ level: 2, key: 'find.mixed', params: { n: data.sec.mixed } });
    level = Math.min(level, 2);
  }
  if (data.webRtc?.leak) {
    items.push({ level: 3, key: 'find.webrtc', params: { list: data.webRtc.pub.join(', ') } });
  }
  if (data.dnsLeak?.verdict?.status === 'leak') {
    const bad = data.dnsLeak.verdict.suspects.slice(0, 3)
      .map(r => r.ip + (r.isp ? '(' + r.isp + ')' : '')).join('、');
    items.push({ level: 2, key: 'find.dnsLeak', params: { list: bad } });
    level = Math.min(level, 2);
  }
  if (!items.length) items.push({ level: 3, key: 'find.allGood' });
  const verdictKey = level === 1 ? 'verdict.bad' : level === 2 ? 'verdict.warn' : 'verdict.good';
  return { items, level, verdictKey, score: sc };
}

export function buildChecklist(data) {
  const list = [{ key: 'todo.cache' }, { key: 'todo.reboot' }, { key: 'todo.bandwidth' },
    { key: 'todo.direct' }, { key: 'todo.qos' }, { key: 'todo.isp' }, { key: 'todo.dns' }];
  if (data.local?.danger?.length) list.push({ key: 'todo.localDanger', params: { list: data.local.danger.join('、') } });
  if (data.sec && !data.sec.secure) list.push({ key: 'todo.https' });
  if (data.webRtc?.leak) list.push({ key: 'todo.webrtc' });
  if (data.dnsLeak?.verdict?.status === 'leak') list.push({ key: 'todo.dnsLeak' });
  const L = data.link || emptyLink();
  if (L.proxyOn || L.tunOn || L.fakeIpOn || tunnelSlow(L)) list.push({ key: 'todo.proxy' });
  const rssi = numOrNull(L.rssi), noise = numOrNull(L.noise);
  if (rssi != null && noise != null && (rssi < -70 || rssi - noise < 20)) list.push({ key: 'todo.channel' });
  if ((numOrNull(L.gwLoadDelta) ?? 0) >= 30) list.push({ key: 'todo.gatewayQueue' });
  return list;
}

export function formatReport(data, t) {
  const sc = computeScore(data);
  const sa = syncAnalysis(data.hist || createHist());
  const lines = [
    '==== ' + t('report.title') + ' ====',
    t('report.time') + new Date().toLocaleString(),
    t('report.ipv4') + (data.ip?.ipv4 || '--'),
    t('report.ipv6') + (data.ip?.ipv6 || '--'),
    t('report.score') + (sc ? sc.score : '--') + '/100'
  ];
  if (sc) lines.push(t('report.basics', { avg: sc.avgAll.toFixed(0), jit: sc.jitAll.toFixed(0), loss: sc.lossAll.toFixed(0) }));
  if (sa.ok) lines.push(t('report.sync', { ratio: (sa.ratio * 100).toFixed(0) }));
  lines.push('', '-- ' + t('report.nodes') + ' --');
  ENDPOINTS.forEach(e => {
    const s = data.results?.[e.name];
    if (s) lines.push(e.name + ': avg ' + s.avg.toFixed(0) + ' / min ' + s.min.toFixed(0) +
      ' / max ' + s.max.toFixed(0) + ' / jit ' + s.jit.toFixed(0) + ' / loss ' + s.loss.toFixed(0) + '%');
  });
  if (data.speed?.dl != null || data.speed?.ul != null) {
    lines.push('', '-- ' + t('report.speed') + ' --',
      t('report.download') + (data.speed.dl?.toFixed(1) ?? '--') + ' Mbps / ' +
      t('report.upload') + (data.speed.ul?.toFixed(1) ?? '--') + ' Mbps');
  }
  if (data.bb) {
    lines.push('', '-- Bufferbloat --',
      t('report.bb', { idle: data.bb.idle.toFixed(0), loaded: data.bb.loaded.toFixed(0), delta: data.bb.delta.toFixed(0), grade: data.bb.grade }));
  }
  if (data.webRtc) {
    lines.push('', '-- WebRTC / NAT --',
      t('report.webrtc', { pub: data.webRtc.pub.join(',') || '-', loc: data.webRtc.loc.join(',') || '-', nat: t(data.webRtc.natKey) }));
  }
  if (data.dnsLeak) {
    lines.push('', '-- DNS Leak --',
      t('report.dnsLeak', {
        verdict: t(data.dnsLeak.verdict.labelKey),
        sources: data.dnsLeak.sources.join('+') || '-',
        ips: data.dnsLeak.resolvers.slice(0, 8).map(r => r.ip).join('、') || '-'
      }));
  }
  if (data.local) {
    lines.push('', '-- ' + t('report.local') + ' --',
      t('report.localPorts', { open: data.local.open.join(',') || '-', danger: data.local.danger.join(',') || '-' }));
  }
  if (data.sec) {
    lines.push('', '-- ' + t('report.security') + ' --',
      t('report.securityLine', { secure: data.sec.secure, mixed: data.sec.mixed, doh: data.sec.doh }));
  }
  const L = data.link || emptyLink();
  if (L.rssi || L.gwAvg || L.pubAvg || L.directAvg || L.dns223 || L.proxyOn || L.tunOn || L.fakeIpOn) {
    lines.push('', '-- ' + t('report.link') + ' --');
    lines.push(t('report.wifiLink', {
      rssi: L.rssi || '--', noise: L.noise || '--', channel: L.channel || '--',
      width: L.width || '--', snr: (numOrNull(L.rssi) != null && numOrNull(L.noise) != null)
        ? (numOrNull(L.rssi) - numOrNull(L.noise)).toFixed(0) : '--'
    }));
    lines.push(t('report.pathLatency', {
      gw: L.gwAvg || '--', pub: L.pubAvg || '--', direct: L.directAvg || '--',
      gwMax: L.gwMax || '--', pubMax: L.pubMax || '--', directMax: L.directMax || '--'
    }));
    lines.push(t('report.dnsCompare', {
      ali: L.dns223 || '--', dnspod: L.dns119 || '--', dns114: L.dns114 || '--'
    }));
    lines.push(t('report.proxyState', {
      proxy: L.proxyOn ? t('common.yes') : t('common.no'),
      tun: L.tunOn ? t('common.yes') : t('common.no'),
      fake: L.fakeIpOn ? t('common.yes') : t('common.no')
    }));
    if (L.gwLoadDelta) lines.push(t('report.gwQueue', { delta: L.gwLoadDelta }));
  }
  lines.push('', '-- ' + t('report.todos') + ' --');
  buildChecklist(data).forEach(item => lines.push('- ' + t(item.key, item.params)));
  return lines.join('\n');
}

/* 改造前 / 改造后对比：同一套字段，输出可直接粘贴的文本表 */
export function formatCompare(before, after, t) {
  if (!before || !after) return '';
  const rows = [
    ['score', before.score, after.score],
    ['avg', before.avg, after.avg],
    ['jit', before.jit, after.jit],
    ['loss', before.loss, after.loss],
    ['download', before.dl, after.dl],
    ['upload', before.ul, after.ul],
    ['gwAvg', before.gwAvg, after.gwAvg],
    ['pubAvg', before.pubAvg, after.pubAvg],
    ['pubMax', before.pubMax, after.pubMax],
    ['directAvg', before.directAvg, after.directAvg],
    ['dns223', before.dns223, after.dns223],
    ['dns119', before.dns119, after.dns119],
    ['dns114', before.dns114, after.dns114],
    ['bbDelta', before.bbDelta, after.bbDelta],
    ['rssi', before.rssi, after.rssi],
    ['snr', before.snr, after.snr]
  ];
  const lines = [
    '==== ' + t('compare.title') + ' ====',
    t('compare.before') + (before.time || '--'),
    t('compare.after') + (after.time || '--'),
    '',
    [t('compare.metric'), t('compare.beforeShort'), t('compare.afterShort')].join(' | ')
  ];
  rows.forEach(([k, a, b]) => lines.push([
    t('compare.' + k), a ?? '--', b ?? '--'
  ].join(' | ')));
  return lines.join('\n');
}

/* ---------- 当前页 URL（保留全部查询参数，便于分享） ---------- */
export function createSelfUrl() {
  const loc = new URL(location.href);
  const segs = loc.pathname.split('/');
  const file = segs.pop() || '';
  const dir = segs.join('/') + (segs.length ? '/' : '');
  return (overrides) => {
    const u = new URL(loc.origin + dir + file);
    const p = new URLSearchParams(loc.search);
    if (overrides) {
      Object.entries(overrides).forEach(([k, v]) => {
        if (v == null || v === '') p.delete(k);
        else p.set(k, String(v));
      });
    }
    u.search = p.toString();
    return u.toString();
  };
}

/* 外部资产搜索：仅提供跳转，不主动扫描他人主机 */
export const FOFA_HREF = 'https://fofa.info/result?qbase64=' + btoa('body="\\"hello\\":\\"mihomo\\"" || body="\\"hello\\":\\"clash\\""');
export const SHODAN_HREF = 'https://www.shodan.io/search?query=port%3A9090%2C9097';
export const ZOOMEYE_HREF = 'https://www.zoomeye.org/searchResult?q=port%3A%229090%22%2C%229097%22';
