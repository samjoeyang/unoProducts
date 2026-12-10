import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ROUNDS, MON_ROUNDS, ENDPOINTS, TIMEOUT, createHist, runProbeRounds, stats,
  runIp, runDns, runSecurity, runWebRTC, runLocalScan, runSpeed, runBufferbloat,
  queryDnsLeak, geoIp, verdictDnsLeak, computeScore, buildFindings, buildChecklist,
  formatReport, createSelfUrl, clashProbe
} from '../lib/net.js';

/* 阶段超时保护：任何一步卡住都不能让整次检测永远停在「检测中」 */
function guard(promise, ms, fallback) {
  let timer;
  const timeout = new Promise(resolve => { timer = setTimeout(() => resolve(fallback), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function resultsFromHist(hist) {
  const out = {};
  ENDPOINTS.forEach(e => { out[e.name] = stats(hist[e.name] || []); });
  return out;
}

const initialData = () => ({
  hist: createHist(),
  results: {},
  progress: 0,
  ip: null,
  dns: null,
  sec: null,
  webRtc: null,
  dnsLeak: null,
  local: null,
  speed: { dl: null, ul: null },
  bb: null,
  findings: null,
  checklist: []
});

export function useDiagnostic(t) {
  const [data, setData] = useState(initialData);
  const dataRef = useRef(data);
  const runningRef = useRef(false);
  const monitorTimer = useRef(null);
  const [status, setStatus] = useState('idle');
  const [stage, setStage] = useState('');
  const [chartVersion, setChartVersion] = useState(0);
  const [monitor, setMonitor] = useState(false);
  const [toast, setToast] = useState('');

  const patch = useCallback((next) => {
    dataRef.current = { ...dataRef.current, ...next };
    setData(dataRef.current);
  }, []);

  const bump = useCallback(() => setChartVersion(v => v + 1), []);
  const notify = useCallback(msg => {
    setToast(msg);
    setTimeout(() => setToast(''), 2600);
  }, []);

  const refreshVerdict = useCallback(() => {
    const cur = dataRef.current;
    const findings = buildFindings(cur);
    patch({ findings, checklist: buildChecklist(cur) });
  }, [patch]);

  /* ---------- 全面检测 ---------- */
  const runFull = useCallback(async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    setStatus('running');
    const hist = createHist();
    patch({
      hist, results: {}, progress: 0, ip: null, dns: null, sec: null,
      webRtc: null, dnsLeak: null, local: null, speed: { dl: null, ul: null },
      bb: null, findings: null, checklist: []
    });

    try {
    setStage('latency');
    const results = await guard(
      runProbeRounds(hist, ROUNDS, n => {
        if (n % 4 === 0 || n === ROUNDS) {
          patch({ progress: n });
          bump();
        }
      }),
      ROUNDS * TIMEOUT + 8000,
      resultsFromHist(hist)
    );
    patch({ results, progress: ROUNDS });
    bump();

    setStage('ip');
    const [ip, dns, sec, webRtc, local] = await guard(
      Promise.all([runIp(), runDns(), runSecurity(), runWebRTC(), runLocalScan()]),
      16000,
      [{ ipv4: null, ipv6: null }, null, null, null, null]
    );
    patch({ ip, dns, sec, webRtc, local });

    setStage('dnsLeak');
    const leakData = await guard(queryDnsLeak(), 14000, { resolvers: [], sources: [], error: 'timeout' });
    const exitGeo = await guard(geoIp(ip?.ipv4), 6000, null);
    patch({ dnsLeak: { ...leakData, exitGeo, verdict: verdictDnsLeak(leakData, exitGeo) } });

    setStage('speed');
    const speed = await guard(
      runSpeed(s => setStage(s === 'dl' ? 'dl' : 'ul')),
      34000,
      { dl: null, ul: null }
    );
    patch({ speed });

    setStage('buffer');
    const bb = await guard(
      runBufferbloat(s => setStage(s === 'idle' ? 'idle' : 'load')),
      48000,
      null
    );
    patch({ bb });

    refreshVerdict();
    } catch (e) {
      notify(t('status.error'));
    } finally {
      refreshVerdict();
      setStatus('done');
      setStage('');
      runningRef.current = false;
    }
  }, [patch, bump, refreshVerdict, notify, t]);

  /* ---------- 持续监控 ---------- */
  const monitorTick = useCallback(async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    const cur = dataRef.current;
    const results = await runProbeRounds(cur.hist, MON_ROUNDS);
    patch({ results });
    bump();
    refreshVerdict();
    runningRef.current = false;
  }, [patch, bump, refreshVerdict]);

  const toggleMonitor = useCallback(() => {
    setMonitor(prev => {
      const next = !prev;
      if (next) {
        monitorTimer.current = setInterval(monitorTick, 60000);
        monitorTick();
        notify(t('status.monitor'));
      } else {
        clearInterval(monitorTimer.current);
        monitorTimer.current = null;
      }
      return next;
    });
  }, [monitorTick, notify, t]);

  useEffect(() => () => clearInterval(monitorTimer.current), []);

  /* ---------- Clash 本机控制端口 ---------- */
  const [clash, setClash] = useState({ busy: false, html: [] });
  const runClash = useCallback(async (hostValue, portsValue) => {
    const host = (hostValue || '127.0.0.1').trim();
    const ports = (portsValue || '').split(',').map(s => s.trim()).filter(s => /^\d+$/.test(s));
    if (!ports.length) return;
    setClash({ busy: true, html: [] });
    const rows = [];
    for (const port of ports) {
      const base = 'http://' + host + ':' + port;
      const r = await clashProbe(base);
      let tone = 'ok';
      let label = 'privacy.clash.safe';
      let detail = 'privacy.clash.safeDetail';
      if (r.proxiesOpen) {
        tone = 'bad'; label = 'privacy.clash.danger'; detail = 'privacy.clash.dangerDetail';
      } else if (r.needsAuth) {
        tone = 'ok'; label = 'privacy.clash.protected'; detail = 'privacy.clash.protectedDetail';
      } else if (r.reachable) {
        tone = 'warn'; label = 'privacy.clash.warn'; detail = 'privacy.clash.warnDetail';
      } else if (r.errKey) {
        detail = r.errKey;
      }
      rows.push({ addr: base, tone, label, detail, version: r.version });
    }
    setClash({ busy: false, html: rows });
  }, []);

  /* ---------- 导出 / 分享 / 复制 ---------- */
  const exportReport = useCallback(() => {
    const txt = formatReport(dataRef.current, t);
    const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'network-report-' + Date.now() + '.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify(t('report.exported'));
  }, [t, notify]);

  const copyLink = useCallback(() => {
    const link = createSelfUrl()();
    const done = () => notify(t('report.copied'));
    const fallback = () => {
      const ta = document.createElement('textarea');
      ta.value = link;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); done(); } catch { notify(link); }
      document.body.removeChild(ta);
    };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(link).then(done, fallback);
    else fallback();
  }, [notify, t]);

  const share = useCallback(async () => {
    const link = createSelfUrl()();
    if (navigator.share) {
      try {
        await navigator.share({ title: t('app.title') + ' ' + t('app.version'), text: t('app.subtitle'), url: link });
        notify(t('report.shared'));
        return;
      } catch { /* user cancelled or unsupported */ }
    }
    copyLink();
  }, [copyLink, notify, t]);

  const clearCache = useCallback(async () => {
    let n = 0;
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map(k => caches.delete(k)));
        n = keys.length;
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        regs.forEach(r => r.unregister());
      }
    } catch { /* ignore */ }
    notify(t('find.allGood') + ' · ' + n);
  }, [notify, t]);

  return {
    data, status, stage, chartVersion, monitor, toast, clash,
    score: computeScore(data),
    runFull, monitorTick, toggleMonitor, runClash,
    exportReport, copyLink, share, clearCache, notify
  };
}
