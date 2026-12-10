import React, { useEffect, useRef, useState } from 'react';
import {
  Check, X, Languages, Sun, Moon, Play, Pause, Share2,
  ChevronLeft, ChevronRight, LoaderCircle
} from 'lucide-react';
import { TIMEOUT } from '../lib/net.js';

/* ---------- 动效降级检测 ---------- */
export function useReducedMotion() {
  const [reduced, setReduced] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mq) return;
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);
  return reduced;
}

export function formatNum(value, digits, locale) {
  if (value == null || Number.isNaN(value)) return '--';
  return new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'zh-CN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  }).format(value);
}

/* ---------- 数字滚动：≥3 位关键数字进场从 0 滚到目标值 ---------- */
export function CountUp({ value, digits = 0, suffix = '', locale = 'zh', className = '', reduced = false }) {
  const [shown, setShown] = useState(value);
  const raf = useRef(0);
  useEffect(() => {
    cancelAnimationFrame(raf.current);
    if (value == null || reduced || !value) {
      setShown(value);
      return;
    }
    const start = performance.now();
    const duration = 1350; // 1.2–1.5s
    const tick = now => {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3); // easeOutCubic
      setShown(value * eased);
      if (p < 1) raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
  }, [value, reduced]);
  return (
    <span className={'num tabular ' + className}>
      {formatNum(shown, digits, locale)}{suffix && <small>{suffix}</small>}
    </span>
  );
}

/* ---------- 胶囊主按钮：按压 + 扫光 ---------- */
export function PillButton({ children, primary = false, className = '', ...props }) {
  return (
    <button className={'pill' + (primary ? ' primary' : '') + (className ? ' ' + className : '')} {...props}>
      <span className="pill-label">{children}</span>
      <span className="shine" aria-hidden="true" />
    </button>
  );
}

/* ---------- 逐项 stagger：JS 只加 class，节奏交给 CSS ---------- */
export function staggerItems(children, step = 80) {
  return React.Children.map(children, (child, i) =>
    React.isValidElement(child)
      ? React.cloneElement(child, { style: { ...(child.props.style || {}), '--i': i * step + 'ms' } })
      : child
  );
}

export function Stagger({ children, className = '', step = 80, as: Tag = 'div' }) {
  return <Tag className={'stagger ' + className}>{staggerItems(children, step)}</Tag>;
}

export function Tag({ tone = 'ok', children }) {
  return <span className={'tag tone-' + tone}>{children}</span>;
}

/* ---------- 顶部导航：进度 + 关闭 + 分享 + 播放 + 语言/主题 ---------- */
export function TopNav({ total, active, playing, autoplay, onJump, onTogglePlay, onShare, closeHref, lang, onLang, theme, onTheme, t }) {
  return (
    <header className="topnav">
      <div className="nav-progress" role="tablist" aria-label={t('nav.hint')}>
        {Array.from({ length: total }, (_, i) => (
          <button
            key={i}
            role="tab"
            aria-selected={i === active}
            aria-label={String(i + 1)}
            className={'progress-seg' + (i < active ? ' read' : '') + (i === active ? ' current' : '')}
            style={{ '--dur': autoplay ? '6500ms' : '0ms' }}
            onClick={() => onJump(i)}
          >
            <i key={`${i}-${active}-${playing}`} />
          </button>
        ))}
      </div>
      <div className="nav-actions">
        <button className="icon-btn" onClick={() => onLang(lang === 'zh' ? 'en' : 'zh')}
          aria-label={t('lang.label')} title={t('lang.label')}>
          <Languages size={16} /><span className="mini-label">{lang === 'zh' ? 'EN' : '中'}</span>
        </button>
        <button className="icon-btn" onClick={onTheme}
          aria-label={theme === 'dark' ? t('theme.toLight') : t('theme.toDark')}
          title={theme === 'dark' ? t('theme.toLight') : t('theme.toDark')}>
          {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
        </button>
        <button className="icon-btn" onClick={onTogglePlay}
          aria-label={playing ? t('nav.pause') : t('nav.play')} title={playing ? t('nav.pause') : t('nav.play')}>
          {playing ? <Pause size={16} /> : <Play size={16} />}
        </button>
        <button className="icon-btn" onClick={onShare} aria-label={t('nav.share')} title={t('nav.share')}>
          <Share2 size={16} />
        </button>
        <a className="icon-btn" href={closeHref} aria-label={t('nav.close')} title={t('nav.close')}>
          <X size={17} />
        </a>
      </div>
    </header>
  );
}

/* ---------- 底部翻页区 ---------- */
export function FooterNav({ index, total, onPrev, onNext, hint, legacyHref, legacyLabel }) {
  return (
    <footer className="footnav">
      <button className="side-btn" onClick={onPrev} disabled={index === 0} aria-label="Prev">
        <ChevronLeft size={18} />
      </button>
      <div className="foot-center">
        <span className="hint">{hint}</span>
        {legacyHref && (
          <a className="legacy-link" href={legacyHref} title={legacyLabel}>{legacyLabel}</a>
        )}
      </div>
      <button className="side-btn" onClick={onNext} disabled={index === total - 1} aria-label="Next">
        <ChevronRight size={18} />
      </button>
    </footer>
  );
}

/* ---------- 折线图：stroke-dashoffset 描边动画 ---------- */
export function LineChart({ hist, endpoints, version, reduced }) {
  const W = 640, H = 210, L = 40, R = 14, T = 16, B = 26;
  let maxV = 50;
  endpoints.forEach(e => (hist[e.name] || []).forEach(v => { if (v < TIMEOUT) maxV = Math.max(maxV, v); }));
  maxV = Math.min(maxV * 1.15, TIMEOUT);
  const n = Math.max(...endpoints.map(e => (hist[e.name] || []).length), 1);
  const x = i => L + (W - L - R) * i / Math.max(n - 1, 1);
  const y = v => H - B - (H - T - B) * Math.min(v, maxV) / maxV;
  return (
    <svg className="linechart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="latency chart">
      {[0, 1, 2, 3, 4].map(k => {
        const v = maxV * k / 4;
        return (
          <g key={k}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="gridline" />
            <text x={L - 7} y={y(v) + 4} className="axis-label" textAnchor="end">{v.toFixed(0)}</text>
          </g>
        );
      })}
      {endpoints.map((e, ei) => {
        const d = hist[e.name] || [];
        if (!d.length) return null;
        const path = d.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1)).join(' ');
        return (
          <g key={`${e.name}-${version}`}>
            <path d={path} fill="none" stroke={e.color} strokeWidth="2" strokeLinecap="round"
              strokeDasharray="1" pathLength="1" className={reduced ? '' : 'draw-line'}
              style={{ animationDelay: ei * 90 + 'ms' }} />
            {d.map((v, i) => v >= TIMEOUT
              ? <circle key={i} cx={x(i)} cy={y(TIMEOUT)} r="2.6" fill="#ff5f6d" opacity=".7" /> : null)}
          </g>
        );
      })}
      {endpoints.map((e, i) => (
        <g key={e.name}>
          <rect x={L + i * 96} y={T - 8} width="9" height="9" rx="2" fill={e.color} />
          <text x={L + i * 96 + 13} y={T} className="axis-label">{e.name}</text>
        </g>
      ))}
    </svg>
  );
}

/* ---------- 抖动热力：按行分组 pop，≤200 元素 ---------- */
export function Heatmap({ hist, endpoints, version }) {
  const rounds = Math.max(...endpoints.map(e => (hist[e.name] || []).length), 0);
  if (!rounds) return null;
  const cells = [];
  endpoints.forEach((e, row) => {
    const d = hist[e.name] || [];
    const ok = d.filter(v => v < TIMEOUT);
    const baseline = ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : 40;
    for (let col = 0; col < rounds; col++) {
      const v = d[col] ?? 0;
      const dev = v >= TIMEOUT ? 1 : Math.min(1, Math.abs(v - baseline) / 80);
      cells.push(
        <i key={`${version}-${row}-${col}`} className="heat-cell"
          style={{ '--dev': dev, '--d': (row * 7 + col * 14) + 'ms' }} />
      );
    }
  });
  return (
    <div className="heatmap" style={{ gridTemplateColumns: `repeat(${rounds}, minmax(0, 1fr))` }}>
      {cells}
    </div>
  );
}

/* ---------- 横向进度条：只动 transform，不动 width ---------- */
export function Meter({ value = 0, tone = 'c1', max = 100, label = '' }) {
  const ratio = Math.max(0, Math.min(1, value / max));
  return (
    <div className="meter" role="meter" aria-valuenow={Math.round(ratio * 100)} aria-label={label}>
      <i className={'meter-fill tone-bg-' + tone} style={{ '--ratio': ratio }} />
    </div>
  );
}

export function Spinner({ label }) {
  return (
    <span className="inline-loading">
      <LoaderCircle size={15} className="spin" /> {label}
    </span>
  );
}

export function ProgressCheck({ done }) {
  return done ? <Check size={15} className="done-icon" /> : <span className="undone-dot" />;
}
