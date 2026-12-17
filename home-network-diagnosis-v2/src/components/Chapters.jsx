import React, { useState } from 'react';
import {
  Activity, ArrowRight, Broom, CircleCheck, Copy, Download, ExternalLink,
  FileText, Globe2, Monitor, Play, Radio, RotateCcw, ScanLine, Share2, Shield,
  ShieldAlert, Timer, Wifi
} from 'lucide-react';
import { ENDPOINTS, TIMEOUT } from '../lib/net.js';
import {
  CountUp, Stagger, staggerItems, Tag, PillButton, LineChart, Heatmap, Meter,
  Spinner, formatNum
} from './ui.jsx';

function Row({ label, value, tone }) {
  return (
    <div className="kv-row">
      <span>{label}</span>
      <b className={tone ? 'tone-text-' + tone : ''}>{value}</b>
    </div>
  );
}

function Placeholder({ t, stage, d }) {
  const status = d?.status;
  if (status === 'running') {
    return (
      <div className="placeholder">
        <Spinner label={stage ? t('stage.' + stage) : t('status.running')} />
        <p>{t('common.detecting')}</p>
      </div>
    );
  }
  if (status === 'done') {
    return (
      <div className="placeholder">
        <p>{t('common.noData')}</p>
      </div>
    );
  }
  return (
    <div className="placeholder">
      <p>{t('common.wait')}</p>
    </div>
  );
}

/* 浏览器探测不到系统层指标：由专家命令引导，用户手动录入 */
function LinkPanel({ t, d }) {
  const L = d.data.link || {};
  const set = key => e => d.setLink({ [key]: e.target.value });
  const check = key => e => d.setLink({ [key]: e.target.checked });
  const field = (label, key) => (
    <label key={key}>{t(label)}<input inputMode="decimal" value={L[key] ?? ''} onChange={set(key)} /></label>
  );
  return (
    <details className="panel link-panel">
      <summary>{t('link.title')}</summary>
      <p className="source-note">{t('link.hint')}</p>
      <span className="panel-label">{t('link.wifi')}</span>
      <div className="field-row">
        {field('link.rssi', 'rssi')}
        {field('link.noise', 'noise')}
        {field('link.channel', 'channel')}
        {field('link.width', 'width')}
      </div>
      <span className="panel-label">{t('link.path')}</span>
      <div className="field-row">
        {field('link.gwAvg', 'gwAvg')}
        {field('link.gwMax', 'gwMax')}
        {field('link.pubAvg', 'pubAvg')}
        {field('link.pubMax', 'pubMax')}
        {field('link.directAvg', 'directAvg')}
        {field('link.directMax', 'directMax')}
        {field('link.gwLoadDelta', 'gwLoadDelta')}
      </div>
      <span className="panel-label">{t('link.dns')}</span>
      <div className="field-row">
        {field('link.dns223', 'dns223')}
        {field('link.dns119', 'dns119')}
        {field('link.dns114', 'dns114')}
      </div>
      <div className="field-row">
        <label><input type="checkbox" checked={!!L.proxyOn} onChange={check('proxyOn')} /> {t('link.proxy')}</label>
        <label><input type="checkbox" checked={!!L.tunOn} onChange={check('tunOn')} /> {t('link.tun')}</label>
        <label><input type="checkbox" checked={!!L.fakeIpOn} onChange={check('fakeIpOn')} /> {t('link.fakeIp')}</label>
      </div>
      <p className="tiny">{t('link.saved')}</p>
    </details>
  );
}

/* ---------- 01 开场 ---------- */
export function Cover({ t, d, goto }) {
  const start = () => {
    d.runFull();
    goto(1);
  };
  return (
    <div className="chapter-inner cover">
      <div className="orbit" aria-hidden="true"><i /><i /><i /><b /></div>
      <p className="kicker">{t('chapter.cover.kicker')}</p>
      <h1 className="hero-title">{t('chapter.cover.title').split('\n').map((line, i) => <span key={i}>{line}</span>)}</h1>
      <p className="hero-sub">{t('chapter.cover.sub')}</p>
      <Stagger className="meta-row" step={90}>
        {[t('cover.meta1'), t('cover.meta2'), t('cover.meta3')].map(x => <span className="meta-chip" key={x}>{x}</span>)}
      </Stagger>
      <div className="hero-actions">
        <PillButton primary onClick={start}><Play size={17} /> {d.status === 'idle' ? t('action.start') : t('action.rerun')}</PillButton>
        <PillButton onClick={() => goto(1)}>{t('action.continue')} <ArrowRight size={16} /></PillButton>
      </div>
      <p className="source-note">{t('common.source')}</p>
    </div>
  );
}

/* ---------- 02 连接画像 ---------- */
export function Profile({ t, lang, d, reduced }) {
  const sc = d.score;
  const conn = typeof navigator !== 'undefined'
    ? (navigator.connection || navigator.mozConnection || navigator.webkitConnection) : null;
  const connText = conn
    ? (conn.effectiveType || t('common.unknown')) + (conn.downlink ? ' · ' + conn.downlink + 'Mbps' : '')
    : t('profile.connFallback');
  return (
    <div className="chapter-inner">
      <p className="kicker">{t('chapter.profile.kicker')}</p>
      <h2 className="hero-title small">{t('chapter.profile.title').split('\n').map((line, i) => <span key={i}>{line}</span>)}</h2>
      <div className="score-hero">
        <div className="score-ring" style={{
          '--v': sc?.score ?? 0,
          '--tone': !sc ? '#6c8cff' : sc.score >= 80 ? '#35d0b0' : sc.score >= 55 ? '#ff9f68' : '#ff5f6d'
        }}>
          <div>
            <CountUp value={sc?.score ?? null} locale={lang} reduced={reduced} className="score-num" />
            <small>/100</small>
          </div>
        </div>
        <div className="score-copy">
          <span className="kicker">{t('profile.score')}</span>
          <strong className={sc ? (sc.score >= 80 ? 'tone-text-ok' : sc.score >= 55 ? 'tone-text-warn' : 'tone-text-bad') : ''}>
            {d.data.findings ? t(d.data.findings.verdictKey) : t('status.idle')}
          </strong>
          {d.status === 'running' && <Spinner label={d.stage ? t('stage.' + d.stage) : t('status.running')} />}
        </div>
      </div>
      <Stagger className="kv-list" step={80}>
        <Row label={t('profile.conn')} value={connText} />
        <Row label={t('profile.ipv4')} value={d.data.ip?.ipv4 || '--'} />
        <Row label={t('profile.ipv6')} value={d.data.ip ? (d.data.ip.ipv6 || t('profile.ipv6No')) : '--'}
          tone={d.data.ip?.ipv6 ? 'ok' : ''} />
      </Stagger>
      <LinkPanel t={t} d={d} />
    </div>
  );
}

/* ---------- 03 延迟与抖动 ---------- */
export function Latency({ t, lang, d, reduced }) {
  const results = d.data.results || {};
  const ready = Object.keys(results).length > 0;
  const sa = d.data.findings;
  const ratio = ready && d.data.hist
    ? (() => {
      const names = ENDPOINTS.map(e => e.name);
      const n = Math.min(...names.map(x => d.data.hist[x].length));
      if (n < 5) return null;
      const base = names.map(nm => {
        const v = d.data.hist[nm].filter(x => x < TIMEOUT);
        return v.length ? v.reduce((a, b) => a + b, 0) / v.length : TIMEOUT;
      });
      let sync = 0;
      for (let r = 0; r < n; r++) {
        let spiked = 0;
        names.forEach((nm, i) => {
          const v = d.data.hist[nm][r];
          if (v >= TIMEOUT || v > base[i] + 40) spiked++;
        });
        if (spiked >= 2) sync++;
      }
      return { ratio: (sync / n * 100).toFixed(0), sync: sync / n > 0.25 };
    })()
    : null;
  return (
    <div className="chapter-inner wide">
      <p className="kicker">{t('chapter.latency.kicker')}</p>
      <h2 className="hero-title small">{t('chapter.latency.title').split('\n').map((line, i) => <span key={i}>{line}</span>)}</h2>
      <p className="hero-sub">{t('chapter.latency.sub')}</p>
      {!ready ? <Placeholder t={t} stage={d.stage} d={d} /> : (
        <div className="latency-grid">
          <div className="panel chart-panel">
            <span className="panel-label">{t('latency.chart')}</span>
            <LineChart hist={d.data.hist} endpoints={ENDPOINTS} version={d.chartVersion} reduced={reduced} />
            <div className="heat-header"><span className="panel-label">{t('latency.heat')}</span></div>
            <Heatmap hist={d.data.hist} endpoints={ENDPOINTS} version={d.chartVersion} />
          </div>
          <div className="panel table-panel">
            <table className="lat-table">
              <thead><tr>
                <th>{t('latency.col.node')}</th><th>{t('latency.col.avg')}</th><th>{t('latency.col.min')}</th>
                <th>{t('latency.col.max')}</th><th>{t('latency.col.jitter')}</th><th>{t('latency.col.loss')}</th>
              </tr></thead>
              <tbody>
                {staggerItems(ENDPOINTS.map(e => {
                  const s = results[e.name] || {};
                  return (
                    <tr key={e.name}>
                      <td><i className="node-dot" style={{ background: e.color }} />{e.name}</td>
                      <td>{formatNum(s.avg ?? 0, 0, lang)}</td>
                      <td>{formatNum(s.min ?? 0, 0, lang)}</td>
                      <td>{formatNum(s.max ?? 0, 0, lang)}</td>
                      <td className={(s.jit ?? 0) > 25 ? 'tone-text-warn' : ''}>{formatNum(s.jit ?? 0, 0, lang)}</td>
                      <td className={(s.loss ?? 0) > 2 ? 'tone-text-bad' : ''}>{formatNum(s.loss ?? 0, 0, lang)}%</td>
                    </tr>
                  );
                }), 80)}
              </tbody>
            </table>
            {d.status === 'running' && <p className="tiny">{t('latency.samples', { n: d.data.progress, total: 20 })}</p>}
            {ratio && (
              <p className="sync-note">
                <Tag tone={ratio.sync ? 'bad' : 'ok'}>
                  {ratio.sync ? t('latency.syncBad', { ratio: ratio.ratio }) : t('latency.syncOk', { ratio: ratio.ratio })}
                </Tag>
              </p>
            )}
            {ready && !ratio && <p className="sync-note"><Tag tone="ok">{t('latency.syncFlat')}</Tag></p>}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- 04 网速 ---------- */
export function Speed({ t, lang, d, reduced }) {
  const { dl, ul } = d.data.speed || {};
  const ready = dl != null || ul != null;
  return (
    <div className="chapter-inner">
      <p className="kicker">{t('chapter.speed.kicker')}</p>
      <h2 className="hero-title small">{t('chapter.speed.title').split('\n').map((line, i) => <span key={i}>{line}</span>)}</h2>
      <p className="hero-sub">{t('chapter.speed.sub')}</p>
      {!ready ? <Placeholder t={t} stage={d.stage} d={d} /> : (
        <Stagger className="speed-grid" step={100}>
          <div className="panel speed-card">
            <span className="panel-label">{t('speed.download')}</span>
            <div className="big-number">
              {dl == null ? <span className="unavailable">{t('speed.unavailable')}</span>
                : <CountUp value={dl} digits={1} suffix=" Mbps" locale={lang} reduced={reduced} />}
            </div>
            <Meter value={dl || 0} max={300} tone="ok" label={t('speed.download')} />
          </div>
          <div className="panel speed-card">
            <span className="panel-label">{t('speed.upload')}</span>
            <div className="big-number">
              {ul == null ? <span className="unavailable">{t('speed.unavailable')}</span>
                : <CountUp value={ul} digits={1} suffix=" Mbps" locale={lang} reduced={reduced} />}
            </div>
            <Meter value={ul || 0} max={100} tone="warn" label={t('speed.upload')} />
          </div>
        </Stagger>
      )}
      {dl != null && ul != null && dl < ul && <Tag tone="bad">{t('speed.anomaly')}</Tag>}
      <p className="source-note">{t('speed.note')}</p>
    </div>
  );
}

/* ---------- 05 饱和 / Bufferbloat ---------- */
export function Buffer({ t, lang, d, reduced }) {
  const bb = d.data.bb;
  return (
    <div className="chapter-inner">
      <p className="kicker">{t('chapter.buffer.kicker')}</p>
      <h2 className="hero-title small">{t('chapter.buffer.title').split('\n').map((line, i) => <span key={i}>{line}</span>)}</h2>
      <p className="hero-sub">{t('chapter.buffer.sub')}</p>
      {!bb ? <Placeholder t={t} stage={d.stage} d={d} /> : (
        <div className="buffer-wrap">
          <div className={'grade-badge grade-' + bb.grade}>
            <span>{t('buffer.grade')}</span><b>{bb.grade}</b>
          </div>
          <Stagger className="kv-list" step={85}>
            <Row label={t('buffer.idle')} value={formatNum(bb.idle, 0, lang) + ' ms'} />
            <Row label={t('buffer.loaded')} value={formatNum(bb.loaded, 0, lang) + ' ms'} />
            <Row label={t('buffer.delta')} value={'+' + formatNum(bb.delta, 0, lang) + ' ms'}
              tone={bb.delta >= 120 ? 'bad' : bb.delta >= 60 ? 'warn' : 'ok'} />
          </Stagger>
          <Meter value={bb.delta} max={200} tone={bb.delta >= 120 ? 'bad' : bb.delta >= 60 ? 'warn' : 'ok'} label={t('buffer.delta')} />
          <p className="source-note">{t('buffer.note')}</p>
        </div>
      )}
    </div>
  );
}

/* ---------- 06 隐私与暴露 ---------- */
export function Privacy({ t, d }) {
  const [tab, setTab] = useState(0);
  const tabs = ['dns', 'webrtc', 'local', 'clash'];
  const [host, setHost] = useState('127.0.0.1');
  const [ports, setPorts] = useState('9090, 9097');
  const verdict = d.data.dnsLeak?.verdict;
  const webRtc = d.data.webRtc;
  const local = d.data.local;
  return (
    <div className="chapter-inner wide">
      <p className="kicker">{t('chapter.privacy.kicker')}</p>
      <h2 className="hero-title small">{t('chapter.privacy.title').split('\n').map((line, i) => <span key={i}>{line}</span>)}</h2>
      <div className="chips" style={{ '--i': tab }}>
        <i className="chip-indicator" aria-hidden="true" />
        {tabs.map((name, i) => (
          <button key={name} className={'chip' + (i === tab ? ' active' : '')} onClick={() => setTab(i)}>
            {t('privacy.tab.' + name)}
          </button>
        ))}
      </div>

      <p className="privacy-status">
        <span className={'status-pill status-' + (d.status || 'idle')}>{t('status.' + (d.status || 'idle'))}</span>
        {d.status === 'idle' && <span>{t('privacy.hintStart')}</span>}
        {d.status === 'done' && <span>{t('privacy.hintDone')}</span>}
      </p>

      <div className="panel privacy-panel" key={tab}>
        {tab === 0 && (
          verdict ? (
            <Stagger step={70}>
              <Tag tone={verdict.tone}>{t(verdict.labelKey)}</Tag>
              {d.data.dnsLeak.resolvers.slice(0, 8).map(r => (
                <Row key={r.ip} label={r.ip} value={[r.country, r.isp].filter(Boolean).join(' · ') || t('common.unknown')} />
              ))}
              <p className="source-note">{t(verdict.detailKey)}</p>
              <p className="tiny">
                {t('privacy.dns.source')}: {d.data.dnsLeak.sources.join(' + ') || '--'}
                {d.data.dnsLeak.exitGeo && ' · ' + t('privacy.dns.exit') + ': ' +
                  [d.data.dnsLeak.exitGeo.country, d.data.dnsLeak.exitGeo.isp].filter(Boolean).join(' · ')}
              </p>
            </Stagger>
          ) : <Placeholder t={t} stage={d.stage} d={d} />
        )}
        {tab === 1 && (
          webRtc ? <Stagger step={75}>
            <Row label={t('privacy.webrtc.pub')} value={webRtc.pub.join(', ') || t('privacy.webrtc.none')} tone={webRtc.leak ? 'warn' : 'ok'} />
            <Row label={t('privacy.webrtc.loc')} value={webRtc.loc.join(', ') || t('privacy.webrtc.none')} />
            <Row label={t('privacy.webrtc.nat')} value={t(webRtc.natKey)} />
            <p className="source-note">{t('privacy.webrtc.note')}</p>
          </Stagger> : <Placeholder t={t} stage={d.stage} d={d} />
        )}
        {tab === 2 && (
          local ? <Stagger step={75}>
            <Row label={t('privacy.local.open')} value={local.open.join('、') || t('privacy.local.none')} />
            <Row label={t('privacy.local.danger')} value={local.danger.join('、') || t('privacy.local.safe')}
              tone={local.danger.length ? 'bad' : 'ok'} />
            <p className="source-note">{t('privacy.local.note')}</p>
          </Stagger> : <Placeholder t={t} stage={d.stage} d={d} />
        )}
        {tab === 3 && (
          <div className="clash-box">
            <div className="field-row">
              <label>{t('privacy.clash.host')}<input value={host} onChange={e => setHost(e.target.value)} /></label>
              <label>{t('privacy.clash.ports')}<input value={ports} onChange={e => setPorts(e.target.value)} /></label>
              <PillButton primary disabled={d.clash.busy} onClick={() => d.runClash(host, ports)}>
                {d.clash.busy ? t('privacy.clash.running') : t('privacy.clash.run')}
              </PillButton>
            </div>
            <p className="source-note">{t('privacy.clash.note')}</p>
            {d.clash.html.map(r => (
              <div className="clash-result" key={r.addr}>
                <div className="clash-head"><code>{r.addr}</code><Tag tone={r.tone}>{t(r.label)}</Tag></div>
                <p className="tiny">{r.version ? 'v' + r.version + ' · ' : ''}{t(r.detail)}</p>
              </div>
            ))}
            <div className="ext-block">
              <b>{t('privacy.ext.title')}</b>
              <div className="ext-links">
                <a href="https://fofa.info/" target="_blank" rel="noopener">FOFA <ExternalLink size={13} /></a>
                <a href="https://www.shodan.io/" target="_blank" rel="noopener">Shodan <ExternalLink size={13} /></a>
                <a href="https://www.zoomeye.org/" target="_blank" rel="noopener">ZoomEye <ExternalLink size={13} /></a>
              </div>
              <p className="source-note">{t('privacy.ext.note')}</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------- 07 结论 ---------- */
export function Verdict({ t, d }) {
  const findings = d.data.findings;
  return (
    <div className="chapter-inner wide">
      <p className="kicker">{t('chapter.verdict.kicker')}</p>
      <h2 className="hero-title small">{t('chapter.verdict.title').split('\n').map((line, i) => <span key={i}>{line}</span>)}</h2>
      <p className="hero-sub">{t('chapter.verdict.sub')}</p>
      {!findings ? <Placeholder t={t} stage={d.stage} d={d} /> : (
        <div className="verdict-grid">
          <div className="panel">
            <h3>{t('verdict.findings')}</h3>
            <Stagger className="finding-list" step={80}>
              {findings.items.map((item, i) => (
                <div className={'finding lv' + item.level} key={i}>
                  <span className="finding-mark">{item.level === 1 ? <ShieldAlert size={16} /> : item.level === 2 ? <Activity size={16} /> : <CircleCheck size={16} />}</span>
                  <p>{t(item.key, item.params)}</p>
                </div>
              ))}
            </Stagger>
          </div>
          <div className="panel">
            <h3>{t('verdict.todos')}</h3>
            <Stagger className="todo-list" step={70}>
              {d.data.checklist.map((item, i) => (
                <div className="todo" key={i}><i /> <span>{t(item.key, item.params)}</span></div>
              ))}
            </Stagger>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- 08 报告 ---------- */
export function Report({ t, d }) {
  return (
    <div className="chapter-inner report">
      <p className="kicker">{t('chapter.report.kicker')}</p>
      <h2 className="hero-title small">{t('chapter.report.title').split('\n').map((line, i) => <span key={i}>{line}</span>)}</h2>
      <p className="hero-sub">{t('chapter.report.sub')}</p>
      <Stagger className="report-actions" step={90}>
        <PillButton primary onClick={d.exportReport}><Download size={17} /> {t('action.export')}</PillButton>
        <PillButton onClick={d.share}><Share2 size={16} /> {t('action.share')}</PillButton>
        <PillButton onClick={d.copyLink}><Copy size={16} /> {t('action.copy')}</PillButton>
        <PillButton onClick={d.toggleMonitor}><Radio size={16} /> {d.monitor ? t('action.monitorOff') : t('action.monitorOn')}</PillButton>
        <PillButton onClick={d.clearCache}><Broom size={16} /> Cache</PillButton>
      </Stagger>
      <div className="panel link-panel">
        <span className="panel-label">{t('compare.title')}</span>
        <div className="field-row">
          <PillButton onClick={d.saveBaseline}><Download size={16} /> {t('action.saveBaseline')}</PillButton>
          <PillButton onClick={d.compareBaseline}><Activity size={16} /> {t('action.compareBaseline')}</PillButton>
          <PillButton onClick={d.clearBaseline}><RotateCcw size={16} /> {t('action.clearBaseline')}</PillButton>
        </div>
        {d.baseline && <p className="tiny">{t('compare.before')}{d.baseline.time}</p>}
        {d.compare && <pre className="tiny compare-box">{d.compare}</pre>}
      </div>
      <div className="report-foot">
        <a href="../">← {t('nav.close')}</a>
        <a href="../home-network-diagnosis/">V1</a>
        <span>{t('brand')} · {t('app.version')}</span>
      </div>
    </div>
  );
}

export const CHAPTER_META = [
  { key: 'cover', color: '#6c8cff', Icon: Play },
  { key: 'profile', color: '#35d0b0', Icon: Wifi },
  { key: 'latency', color: '#ff9f68', Icon: Activity },
  { key: 'speed', color: '#b58cff', Icon: Timer },
  { key: 'buffer', color: '#ff6f9c', Icon: Globe2 },
  { key: 'privacy', color: '#58d3f0', Icon: Shield },
  { key: 'verdict', color: '#7ee787', Icon: FileText },
  { key: 'report', color: '#f2c94c', Icon: Monitor }
];
