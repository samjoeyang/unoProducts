import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CHAPTER_META, Cover, Profile, Latency, Speed, Buffer, Privacy, Verdict, Report
} from './components/Chapters.jsx';
import { TopNav, FooterNav, useReducedMotion } from './components/ui.jsx';
import { useDiagnostic } from './hooks/useDiagnostic.js';
import { translator } from './lib/i18n.js';

const VIEWS = [Cover, Profile, Latency, Speed, Buffer, Privacy, Verdict, Report];
const AUTOPLAY_MS = 6500; // 自动播放停留 5–8s
const SWIPE_THRESHOLD = 40;

export default function App() {
  const [lang, setLang] = useState(() => {
    try { return localStorage.getItem('hnd2-lang') === 'en' ? 'en' : 'zh'; } catch { return 'zh'; }
  });
  const [theme, setTheme] = useState(() => {
    try { return localStorage.getItem('hnd2-theme') === 'light' ? 'light' : 'dark'; } catch { return 'dark'; }
  });
  const [index, setIndex] = useState(0);
  const [ghost, setGhost] = useState(null);
  const [fxId, setFxId] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [replay, setReplay] = useState(0);
  const reduced = useReducedMotion();
  const t = useMemo(() => translator(lang), [lang]);
  const d = useDiagnostic(t);

  const autoTimer = useRef(null);
  const ghostTimer = useRef(null);
  const pointer = useRef(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('hnd2-theme', theme); } catch { /* ignore */ }
  }, [theme]);
  useEffect(() => {
    document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
    try { localStorage.setItem('hnd2-lang', lang); } catch { /* ignore */ }
  }, [lang]);

  /* ---------- 翻页：立即响应，旧页作为 ghost 退场 300ms ---------- */
  const goto = useCallback((next) => {
    const n = Math.max(0, Math.min(VIEWS.length - 1, next));
    if (n === index) return;
    clearTimeout(ghostTimer.current);
    setGhost({ index, id: Date.now() });
    ghostTimer.current = setTimeout(() => setGhost(null), 320);
    setFxId(Date.now());
    setIndex(n);
    setReplay(v => v + 1);
  }, [index]);

  useEffect(() => () => {
    clearTimeout(autoTimer.current);
    clearTimeout(ghostTimer.current);
  }, []);

  /* ---------- 自动播放 ---------- */
  useEffect(() => {
    clearTimeout(autoTimer.current);
    if (!playing) return;
    autoTimer.current = setTimeout(() => {
      if (index < VIEWS.length - 1) goto(index + 1);
      else setPlaying(false);
    }, AUTOPLAY_MS);
    return () => clearTimeout(autoTimer.current);
  }, [playing, index, goto]);

  /* ---------- 键盘 / 手势 / 左右点按分区 ---------- */
  useEffect(() => {
    const onKey = e => {
      if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
      if (e.key === 'ArrowLeft') goto(index - 1);
      if (e.key === 'ArrowRight') goto(index + 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [goto, index]);

  const onPointerDown = e => { pointer.current = { x: e.clientX, y: e.clientY, t: Date.now() }; };
  const onPointerUp = e => {
    const p = pointer.current;
    pointer.current = null;
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    if (Math.abs(dx) >= SWIPE_THRESHOLD && Math.abs(dx) > Math.abs(dy)) {
      goto(dx < 0 ? index + 1 : index - 1);
      return;
    }
    if (p.t && Date.now() - p.t < 400 && Math.abs(dx) < 10 && Math.abs(dy) < 10) {
      if (e.target.closest('button,a,input,label,.chips,.clash-box,.panel')) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const ratio = (e.clientX - rect.left) / rect.width;
      if (ratio < 0.2) goto(index - 1);
      else if (ratio > 0.8) goto(index + 1);
    }
  };

  const chapterProps = { t, lang, d, reduced, goto };
  const View = VIEWS[index];
  const meta = CHAPTER_META[index];

  return (
    <div className="app" data-reduced={reduced ? '1' : '0'}>
      <div className="bg-stack" aria-hidden="true">
        {CHAPTER_META.map((m, i) => (
          <div key={m.key} className="bg-layer" style={{ '--c': m.color, opacity: i === index ? 1 : 0 }} />
        ))}
        <div className="texture" />
        <div className="ambient ambient-a" />
        <div className="ambient ambient-b" />
      </div>

      <div className="stage" onPointerDown={onPointerDown} onPointerUp={onPointerUp}>
        <TopNav
          total={VIEWS.length} active={index} playing={playing} autoplay={playing}
          onJump={goto} onTogglePlay={() => setPlaying(v => !v)}
          onShare={d.share} closeHref="../" lang={lang}
          onLang={setLang} theme={theme} onTheme={() => setTheme(v => v === 'dark' ? 'light' : 'dark')}
          t={t}
        />

        <main className="chapter-stack">
          {ghost && (
            <div className="chapter-layer ghost" key={'ghost-' + ghost.id} aria-hidden="true">
              {React.createElement(VIEWS[ghost.index], chapterProps)}
            </div>
          )}
          <div className="chapter-layer active" key={`${index}-${lang}-${theme}-${replay}`}>
            {React.createElement(View, chapterProps)}
          </div>
        </main>

        <FooterNav
          index={index} total={VIEWS.length}
          onPrev={() => goto(index - 1)} onNext={() => goto(index + 1)}
          hint={t('nav.hint')}
          legacyHref="../home-network-diagnosis/" legacyLabel={t('nav.legacy')}
        />
      </div>

      {fxId > 0 && !reduced && (
        <>
          <div className="glow-sweep" key={'glow-' + fxId} style={{ '--c': meta.color }} aria-hidden="true" />
          <div className="flare" key={'flare-' + fxId} aria-hidden="true" />
        </>
      )}
      {d.toast && <div className="toast" role="status">{d.toast}</div>}
      <span className="sr-only">{t('brand')} · {t('app.title')} {t('app.version')}</span>
    </div>
  );
}
