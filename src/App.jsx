import { useState, useEffect, useMemo, useRef, useLayoutEffect, useId } from 'react'
import {
  ArrowRight, ArrowUpRight, Box, Cloud, CreditCard, ExternalLink,
  LayoutGrid, LockKeyhole, Menu, Monitor, Moon, Search, ShieldCheck,
  Sparkles, Sun
} from 'lucide-react'
import { APPS, DESKTOP_APPS, SKILLS, APIS, API_BASE } from './data.js'
import AppIcon from './icons.jsx'
import { useMe, loginUrl, logoutUrl } from './session.js'
import { useI18n } from './i18n.jsx'
import { useTheme } from './theme.js'

// 介绍文字：默认按行数折叠，只有真的溢出时才出现「展开 / 收起」
function Desc({ text, lines = 5, expand = '展开', collapse = '收起' }) {
  const [open, setOpen] = useState(false)
  const [needToggle, setNeedToggle] = useState(false)
  const ref = useRef(null)
  const id = useId()

  useLayoutEffect(() => {
    const el = ref.current
    if (!el || open) return
    const measure = () => setNeedToggle(el.scrollHeight - el.clientHeight > 2)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [text, open, lines])

  return (
    <>
      <div ref={ref} id={id} className={open ? 'desc' : 'desc clamp'}
        style={open ? undefined : { WebkitLineClamp: lines }}>
        {text}
      </div>
      {needToggle && (
        <button type="button" className="more" aria-expanded={open} aria-controls={id}
          onClick={e => { e.preventDefault(); e.stopPropagation(); setOpen(v => !v) }}
          onKeyDown={e => e.stopPropagation()}>
          {open ? collapse : expand}
        </button>
      )}
    </>
  )
}

function AppCard({ a, t, tx }) {
  const cls = a.status === 'live' ? 'live' : a.status === 'open' ? 'open' : 'src'
  const label = a.status === 'live' ? t('badgeLive') : a.status === 'open' ? t('badgeOpen') : t('badgeDesktop')
  const go = a.status === 'live' ? t('goLive') : a.status === 'desktop' ? t('goDesktop') : t('goOpen')
  return (
    <div className="product">
      <span className="product-icon"><AppIcon name={a.ico} size={21} /></span>
      <h4>{tx(a.name)}</h4>
      <Desc text={tx(a.desc)} lines={4} expand={tx('展开')} collapse={tx('收起')} />
      <div className="product-foot">
        <span className="badge-group">
          <span className={`badge ${cls}`}>{a.label && tx(a.label) !== a.label ? tx(a.label) : label}</span>
          {(a.platforms || []).map(p => <span key={p} className="badge plat">{p}</span>)}
        </span>
      </div>
      <a className="app-go stretch" href={a.link} target="_blank" rel="noopener">
        {go} <ArrowUpRight size={14} aria-hidden="true" />
      </a>
    </div>
  )
}

function SkillCard({ s, t, tx }) {
  const [done, setDone] = useState(false)
  const timer = useRef(null)
  const { lang } = useI18n()
  const url = s.url || new URL('skills/' + s.slug + '/SKILL.md', location.href).href
  const copy = () => {
    const name = tx(s.name)
    const desc = tx(s.desc)
    const prompt = lang === 'en'
      ? `Please install this Skill:\n[Name] ${name}\n[Description] ${desc}\n[Install URL] ${url}\n\nLoad and install the Skill from the URL above, keeping the full directory structure.`
      : `请安装这个 Skill：\n【名称】${name}\n【简介】${desc}\n【安装地址】${url}\n\n请从上述地址加载并安装该 Skill（保持目录结构完整）。`
    navigator.clipboard.writeText(prompt).then(() => {
      setDone(true)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => setDone(false), 1800)
    }).catch(() => {
      if (navigator.clipboard) navigator.clipboard.writeText(url)
    })
  }
  return (
    <div className={`product skill${done ? ' done' : ''}`} role="button" tabIndex={0}
      aria-label={`${t('copyPrompt')}：${tx(s.name)}`} onClick={copy}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); copy() } }}>
      <span className="product-icon"><AppIcon name={s.ico} size={21} /></span>
      <h4>{tx(s.name)}</h4>
      <Desc text={tx(s.desc)} lines={5} expand={tx('展开')} collapse={tx('收起')} />
      <div className="product-foot">
        <span className="badge-group">{(s.tags || []).map((tag, i) => <span key={i} className="badge src">{tx(tag)}</span>)}</span>
      </div>
      <div className="app-go copy-hint">
        {done ? t('copied') : t('copyPrompt')} <ArrowRight size={14} aria-hidden="true" />
      </div>
    </div>
  )
}

export default function App() {
  const [showApi] = useState(() => new URLSearchParams(location.search).get('show') === 'true')
  const [toast, setToast] = useState('')
  const [activeCat, setActiveCat] = useState('all')
  const [apiSearch, setApiSearch] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const me = useMe() // undefined=探测中; null=未登录; object=已登录
  const toastTimer = useRef(null)
  const { t, tx, lang, setLang } = useI18n()
  const { theme, toggle } = useTheme()

  const showToast = (msg) => {
    setToast(msg)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(''), 2000)
  }

  const totalEp = APIS.reduce((n, c) => n + c.items.length, 0)
  const generalSkills = SKILLS.filter(s => s.group !== 'legal')
  const legalSkills = SKILLS.filter(s => s.group === 'legal')
  const avatarUrl = me?.picture || me?.avatar_url || me?.avatar || ''
  const userLabel = me?.name || me?.email || '已登录'

  const visibleCats = useMemo(() => {
    const q = apiSearch.trim().toLowerCase()
    return APIS
      .map(cat => ({
        ...cat,
        items: cat.items.filter(it => !q || it.p.toLowerCase().includes(q) || tx(it.d).toLowerCase().includes(q))
      }))
      .filter(cat => (activeCat === 'all' || cat.key === activeCat) && cat.items.length > 0)
  }, [apiSearch, activeCat, lang])

  const copyApi = (p) => {
    const full = /^https?:\/\//.test(p) ? p : API_BASE + p
    navigator.clipboard.writeText(full).then(() => showToast(t('toastCopied') + full))
      .catch(() => showToast(t('toastFailed') + full))
  }

  const closeMenu = () => setMenuOpen(false)

  return (
    <>
      <a className="skip-link" href="#main">{t('skip')}</a>

      <header className="site-header">
        <div className="wrap nav">
          <a className="brand" href="#top" aria-label={t('brand')}>
            <img src="/assets/img/logo.png" alt={`${t('brand')} Logo`} width="30" height="42" />
            <span className="brand-text"><strong>{t('brand')}</strong><small>{t('brandSub')}</small></span>
          </a>

          <nav className={`nav-links${menuOpen ? ' open' : ''}`} id="main-menu" aria-label={t('navAria')}>
            <a href="#apps" onClick={closeMenu}>{t('navApps')}</a>
            <a href="#desktop" onClick={closeMenu}>{t('navDesktop')}</a>
            <a href="#skills" onClick={closeMenu}>{t('navSkills')}</a>
            {showApi && <a href="#apis" onClick={closeMenu}>{t('apiTitle')}</a>}
            {showApi && <a href="https://utils.api.zhenzhidaole.com/doc" target="_blank" rel="noopener">{t('ctaDocs')}</a>}
            <span className="nav-auth">
              {me === undefined ? null : me ? (
                <>
                  <span className="nav-user" title={me.email || me.sub}>
                    <span className="nav-avatar" aria-hidden="true">
                      <span>{userLabel.slice(0, 1).toUpperCase()}</span>
                      {avatarUrl && <img src={avatarUrl} alt="" referrerPolicy="no-referrer"
                        onError={e => { e.currentTarget.remove() }} />}
                    </span>
                    <span className="nav-user-name">{userLabel}</span>
                  </span>
                  <a href={logoutUrl()}>{t('logout')}</a>
                </>
              ) : (
                <a href={loginUrl()}>{t('login')}</a>
              )}
            </span>
          </nav>

          <div className="nav-actions">
            <button className="icon-btn lang-btn" type="button" onClick={() => setLang(lang === 'en' ? 'zh' : 'en')}
              aria-label={lang === 'en' ? '切换为中文' : 'Switch to English'} title="中文 / English">
              {lang === 'en' ? <>EN<span>/中</span></> : <>中<span>/EN</span></>}
            </button>
            <button className="icon-btn" type="button" onClick={toggle}
              aria-label={lang === 'en' ? 'Toggle light and dark theme' : '切换深浅主题'}
              title={lang === 'en' ? 'Toggle light and dark theme' : '切换深浅主题'}>
              {theme === 'dark' ? <Moon className="icon-moon" size={17} aria-hidden="true" /> : <Sun className="icon-sun" size={17} aria-hidden="true" />}
            </button>
            <button className="icon-btn menu-btn" type="button" aria-label={menuOpen ? '关闭菜单' : '打开菜单'}
              aria-expanded={menuOpen} aria-controls="main-menu" onClick={() => setMenuOpen(v => !v)}>
              <Menu size={18} aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      <main id="main">
        <section className="hero" id="top">
          <div className="wrap hero-grid">
            <div className="hero-copy">
              <p className="eyebrow"><span className="dot" />{t('heroEyebrow')}</p>
              <h1 dangerouslySetInnerHTML={{ __html: t('heroTitle') }} />
              <p className="hero-desc">{t('heroDesc')}</p>
              <div className="hero-actions">
                <a className="btn btn-primary" href="#apps"><span>{t('heroPrimary')}</span><ArrowRight size={16} aria-hidden="true" /></a>
                <a className="btn btn-ghost" href="#skills">{t('heroSecondary')}</a>
              </div>
              <div className="hero-note"><ShieldCheck size={16} aria-hidden="true" /><span>{t('heroNote')}</span></div>
            </div>

            <div className="hero-visual" aria-hidden="true">
              <div className="visual-glow" />
              <div className="float-card card-main">
                <div className="card-top"><span className="card-dots"><i /><i /><i /></span><span>products.zhenzhidaole.com</span></div>
                <div className="card-body">
                  <span className="tag-line">{t('visualTag')}</span>
                  <div className="chips">
                    <span><Monitor size={15} /> Web apps</span>
                    <span><LayoutGrid size={15} /> Desktop</span>
                    <span><Sparkles size={15} /> AI Skill</span>
                    <span><Cloud size={15} /> API</span>
                  </div>
                  <div className="mini-bars"><i /><i /><i /><i /><i /><i /></div>
                </div>
              </div>
              <div className="float-card card-a"><LockKeyhole size={17} /><span>UNOAuth</span></div>
              <div className="float-card card-b"><CreditCard size={17} /><span>UNOPay</span></div>
              <div className="float-card card-c"><Box size={17} /><span>unobox</span></div>
            </div>
          </div>

          <div className="wrap stats">
            <div className="stat"><strong>{APPS.length}</strong><span>{t('statApps')}</span></div>
            <div className="stat"><strong>{DESKTOP_APPS.length}</strong><span>{t('statDesktop')}</span></div>
            <div className="stat"><strong>{SKILLS.length}</strong><span>{t('statSkills')}</span></div>
            <div className="stat"><strong>{totalEp}</strong><span>{t('statApis')}</span></div>
            <p className="stats-note">{t('statsNote')}</p>
          </div>
        </section>

        <section className="section" id="apps">
          <div className="wrap">
            <div className="section-head section-head-row">
              <div>
                <p className="kicker">WEB APPS</p>
                <h2>{t('appsTitle')}</h2>
                <p>{t('appsDesc')}</p>
              </div>
              <a className="btn btn-outline" href="#desktop">{t('navDesktop')} <ArrowRight size={15} aria-hidden="true" /></a>
            </div>
            <div className="grid-3">
              {APPS.map((a, i) => <AppCard key={i} a={a} t={t} tx={tx} />)}
            </div>
          </div>
        </section>

        <section className="section section-alt" id="desktop">
          <div className="wrap">
            <div className="section-head">
              <p className="kicker">DESKTOP</p>
              <h2>{t('desktopTitle')}</h2>
              <p>{t('desktopDesc')}</p>
            </div>
            <div className="grid-4">
              {DESKTOP_APPS.map((a, i) => <AppCard key={i} a={a} t={t} tx={tx} />)}
            </div>
          </div>
        </section>

        <section className="section" id="skills">
          <div className="wrap">
            <div className="section-head">
              <p className="kicker">AI SKILLS</p>
              <h2>{t('skillsTitle')}</h2>
              <p>{t('skillsDesc')}</p>
            </div>
            <h3 className="group-title">{t('skillsGeneral')} <small>({generalSkills.length})</small></h3>
            <div className="grid-3">
              {generalSkills.map((s, i) => <SkillCard key={i} s={s} t={t} tx={tx} />)}
            </div>
            <hr className="skill-divider" />
            <h3 className="group-title">{t('skillsLegal')} <small>({legalSkills.length})</small></h3>
            <div className="grid-3">
              {legalSkills.map((s, i) => <SkillCard key={i} s={s} t={t} tx={tx} />)}
            </div>
          </div>
        </section>

        {showApi && (
          <section className="section section-alt" id="apis">
            <div className="wrap">
              <div className="section-head">
                <p className="kicker">API</p>
                <h2>{t('apiTitle')}</h2>
                <p><code>{API_BASE}</code> · {t('apiDesc')}</p>
              </div>
              <div className="api-tools">
                <label className="search"><Search size={17} aria-hidden="true" />
                  <input value={apiSearch} onChange={e => setApiSearch(e.target.value)} placeholder={t('apiSearch')} />
                </label>
                <div className="chip-row">
                  <button className={`chip${activeCat === 'all' ? ' active' : ''}`} onClick={() => setActiveCat('all')}>{t('apiAll')}</button>
                  {APIS.map(c => (
                    <button key={c.key} className={`chip${activeCat === c.key ? ' active' : ''}`} onClick={() => setActiveCat(c.key)}>
                      {tx(c.label)} ({c.items.length})
                    </button>
                  ))}
                </div>
              </div>
              <div id="apiList">
                {visibleCats.length === 0
                  ? <div className="empty">{t('apiEmpty')}</div>
                  : visibleCats.map(cat => (
                    <div className="cat" key={cat.key}>
                      <div className="cat-title"><span className="n">{tx(cat.label)}</span></div>
                      {cat.items.map((it, i) => (
                        <div className="ep" key={i}>
                          <span className={`m ${it.m}`}>{it.m}</span>
                          <span className="path">{it.p}</span>
                          <span className="d">{tx(it.d)}</span>
                          <button className="copy" onClick={() => copyApi(it.p)}>{t('apiCopy')}</button>
                        </div>
                      ))}
                    </div>
                  ))
                }
              </div>
            </div>
          </section>
        )}

        <section className="cta" id="contact">
          <div className="wrap cta-inner">
            <div className="cta-copy">
              <div>
                <h2>{t('ctaTitle')}</h2>
                <p>{t('ctaDesc')}</p>
              </div>
              <div className="cta-actions">
                <a className="btn btn-light" href="https://zhenzhidaole.com/" target="_blank" rel="noopener">
                  <span>{t('ctaPortal')}</span><ExternalLink size={15} aria-hidden="true" />
                </a>
                <a className="btn btn-light-ghost" href="https://utils.api.zhenzhidaole.com/doc" target="_blank" rel="noopener">
                  {t('ctaDocs')}
                </a>
              </div>
            </div>
            <figure className="contact-qr">
              <img src="assets/img/wechat-qr.png" width="104" height="104" loading="lazy" decoding="async"
                alt={t('contactQrAlt')} />
              <figcaption>
                <strong>{t('contactQrTitle')}</strong>
                <span>{t('contactQrDesc')}</span>
              </figcaption>
            </figure>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="wrap footer-grid">
          <div className="footer-brand">
            <img src="/assets/img/logo.png" alt={`${t('brand')} Logo`} width="30" height="42" />
            <div><strong>{t('footerBrand')}</strong><p>{t('footerTagline')}</p></div>
          </div>
          <nav className="footer-links" aria-label={t('footerNav')}>
            <a href="#apps">{t('navApps')}</a>
            <a href="#skills">{t('navSkills')}</a>
            <a href="https://zhenzhidaole.com/" target="_blank" rel="noopener">{t('ctaPortal')}</a>
            <a href="https://utils.api.zhenzhidaole.com/doc" target="_blank" rel="noopener">{t('ctaDocs')}</a>
          </nav>
          <div className="footer-meta">
            <p>{t('faqDesc')}</p>
            <p><a href="/faq.html">{t('faq')}</a> · <a href="/authentic.html">{t('authentic')}</a></p>
          </div>
        </div>
      </footer>

      <div className={`toast${toast ? ' show' : ''}`}>{toast}</div>
    </>
  )
}
