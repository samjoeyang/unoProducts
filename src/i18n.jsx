// 门户双语（zh / en）：对齐官网不丁科技 UI 的中英切换机制。
// - t(key)：界面文案
// - tx(zh)：数据文案（应用/Skill/接口说明）的英文映射，未收录则原文返回
import { createContext, useContext, useEffect, useMemo, useState } from 'react'

const LANG_KEY = 'zzd-site-lang'

const UI = {
  zh: {
    skip: '跳到主要内容',
    brand: '不丁科技', brandSub: '应用与接口门户',
    navApps: '网页应用', navDesktop: '桌面端应用', navSkills: 'Skills', navApis: 'API 接口',
    navDocs: '接口文档', navAria: '主导航', login: '登录', logout: '退出',
    heroEyebrow: '网页应用 · 桌面端 · AI Skill · API 接口',
    heroTitle: '一站式入口，<br>让每个工具都被找到。',
    heroDesc: '网页应用、桌面客户端、可一键安装的 AI Skill 与支持 CORS 的后端接口，全部汇聚在同一处。找工具、查接口，一步到位。',
    heroPrimary: '浏览应用', heroSecondary: '查看 Skills',
    heroNote: '本地优先 · 数据主权 · 长期维护',
    visualTag: '不丁科技 · 一站式产品入口',
    statApps: '网页应用', statDesktop: '桌面产品', statSkills: 'AI Skill', statApis: 'API 接口',
    statsNote: '数据来自本站产品清单，随目录更新',
    appsKicker: 'WEB APPS', appsTitle: '网页应用', appsDesc: '打开浏览器即可使用。点「访问 / 打开」进入对应应用。',
    desktopKicker: 'DESKTOP', desktopTitle: '桌面端应用', desktopDesc: '原生客户端，本地优先、离线可用。前往官网获取对应平台安装包。',
    skillsKicker: 'AI SKILLS', skillsTitle: 'Skills', skillsDesc: '点击卡片复制「安装提示词」，粘贴到 WorkBuddy 即可从本站 URL 安装。',
    skillsGeneral: '通用工具', skillsLegal: '法律与维权',
    apiKicker: 'API', apiTitle: 'API 接口', apiDesc: '基础地址与全部接口支持 CORS 跨域；点击「复制」获取完整地址。',
    apiSearch: '搜索接口路径或说明…', apiAll: '全部', apiEmpty: '没有匹配的接口', apiCopy: '复制',
    badgeLive: '已上线', badgeOpen: '可直接打开', badgeDesktop: '桌面端',
    goLive: '访问', goOpen: '打开', goDesktop: '前往下载',
    copyPrompt: '点击复制安装提示词', copied: '已复制 ✓', toastCopied: '已复制：', toastFailed: '复制失败，请手动复制：',
    ctaTitle: '从门户开始，找到你要的工具', ctaDesc: '产品清单、安装方式、接口文档与 Skill 入口，都在同一个地方。',
    ctaPortal: '访问主官网', ctaDocs: '接口文档',
    contactQrTitle: '微信扫码联系', contactQrDesc: '扫码添加微信，咨询产品、方案与合作。', contactQrAlt: '微信联系二维码',
    footerBrand: '不丁科技 · 应用与接口门户', footerTagline: '软件 · 产品 · 长期主义',
    footerNav: '页脚导航', faq: '常见问题 FAQ', authentic: '正品与商标权属声明',
    faqDesc: '本门户聚合网站目录下的网页应用、桌面端应用与后端接口。',
  },
  en: {
    skip: 'Skip to main content',
    brand: 'UNO Tech', brandSub: 'Apps & API hub',
    navApps: 'Web apps', navDesktop: 'Desktop', navSkills: 'Skills', navApis: 'API',
    navDocs: 'API docs', navAria: 'Main navigation', login: 'Sign in', logout: 'Sign out',
    heroEyebrow: 'Web apps · Desktop · AI Skills · APIs',
    heroTitle: 'One hub,<br>every tool in reach.',
    heroDesc: 'Web apps, desktop clients, one-click installable AI Skills and CORS-enabled APIs — all in one place. Find the tool, check the endpoint, done.',
    heroPrimary: 'Explore apps', heroSecondary: 'View Skills',
    heroNote: 'Local-first · Data sovereignty · Long-term maintenance',
    visualTag: 'UNO Tech · One entry point for every product',
    statApps: 'Web apps', statDesktop: 'Desktop apps', statSkills: 'AI Skills', statApis: 'API endpoints',
    statsNote: 'Figures from this site catalog, updated with the directory',
    appsKicker: 'WEB APPS', appsTitle: 'Web apps', appsDesc: 'Open in any browser. Click Visit / Open to launch.',
    desktopKicker: 'DESKTOP', desktopTitle: 'Desktop apps', desktopDesc: 'Native clients, local-first and offline-ready. Get installers from each product site.',
    skillsKicker: 'AI SKILLS', skillsTitle: 'Skills', skillsDesc: 'Click a card to copy the install prompt, paste it into WorkBuddy to install from this site.',
    skillsGeneral: 'General tools', skillsLegal: 'Legal & IP enforcement',
    apiKicker: 'API', apiTitle: 'API endpoints', apiDesc: 'Base URL and all endpoints support CORS. Click Copy for the full address.',
    apiSearch: 'Search path or description…', apiAll: 'All', apiEmpty: 'No matching endpoints', apiCopy: 'Copy',
    badgeLive: 'Live', badgeOpen: 'Open directly', badgeDesktop: 'Desktop',
    goLive: 'Visit', goOpen: 'Open', goDesktop: 'Download',
    copyPrompt: 'Click to copy install prompt', copied: 'Copied ✓', toastCopied: 'Copied: ', toastFailed: 'Copy failed, please copy manually: ',
    ctaTitle: 'Start at the hub — find the tool you need', ctaDesc: 'Product list, install guides, API docs and Skill entries, all in one place.',
    ctaPortal: 'Main website', ctaDocs: 'API docs',
    contactQrTitle: 'Scan to connect on WeChat', contactQrDesc: 'Scan to add our WeChat for products, solutions and partnerships.', contactQrAlt: 'WeChat contact QR code',
    footerBrand: 'UNO Tech · Apps & API hub', footerTagline: 'Software · Products · Built to last',
    footerNav: 'Footer navigation', faq: 'FAQ', authentic: 'Authenticity & trademark notice',
    faqDesc: 'This hub aggregates web apps, desktop apps and backend APIs under this site.',
  },
}

// 数据文案英译：键为中文原文，tx() 命中则替换。
const DATA_EN = {
  // 网页应用
  '司法资源工具': 'Legal resource tools',
  '律师·律所·公证·司法鉴定·法律援助·人民调解·仲裁·司法所·商标分类·案由查询·诉讼费测算一站式查询。': 'One-stop lookup for lawyers, firms, notaries, forensic experts, legal aid, mediation, arbitration, trademark classes, case causes and court-fee calculators.',
  '旅途 · 旅游行程规划': 'Trip · Travel planner',
  '多行程管理、配色切换、ZIP/JSON 备份导入导出、PDF 行程单生成。': 'Multiple trips, theme switching, ZIP/JSON backup and import/export, PDF itinerary generation.',
  '会议签到系统': 'Meeting check-in',
  '创建会议、AI 粘贴填充表单（MIF v1）、扫码/手写签名签到、日历导出、管理口令；数据云端存储，多设备实时同步。': 'Create meetings, AI paste-to-fill (MIF v1), QR / handwritten-signature check-in, calendar export and admin password; cloud storage with real-time multi-device sync.',
  '家庭网络诊断专家 V2': 'Home network doctor V2',
  '沉浸式全屏诊断：延迟/抖动/网速/DNS/DNS 泄漏/IPv6，自动定位瓶颈并给出可执行修复步骤，支持导出诊断报告；旧版 V1 可从页面底部进入。': 'Immersive full-screen diagnostics for latency, jitter, speed, DNS, DNS leaks and IPv6, with automatic bottleneck detection, actionable fixes and exportable reports; legacy V1 linked at the bottom.',
  'Excel 处理工具': 'Excel processor',
  '在线读取、处理与转换 Excel 表格数据。': 'Read, process and convert spreadsheet data online.',
  '视频播放器': 'Video player',
  '网页视频播放器，支持常用播放控制。': 'Web video player with everyday playback controls.',
  '美食评价生成器': 'Food review generator',
  '生成可分享的美食评价卡片/页面。': 'Generate shareable food review cards and pages.',
  '电子书阅读器': 'eBook reader',
  '在线电子书阅读，支持多格式与阅读设置。': 'Online ebook reading with multiple formats and reading settings.',
  'KidKit 学习小工具合集': 'KidKit learning tools',
  '儿童学习工具合集：认识时钟与日历、汉字笔顺动画与笔顺挑战、字母打字学英语（分类词库+语音朗读+指法提示）、识典古籍检索等。': 'Kids learning tools: clock and calendar, Chinese character stroke animations and quizzes, typing English with word lists, speech and finger hints, classical text search.',
  '短链生成器': 'Short link generator',
  '在线 URL 短链接生成工具：输入长网址一键生成安全短链接，便于分享与传播。': 'Turn long URLs into safe short links in one click for easy sharing.',
  'KV 管理后台': 'KV admin console',
  'Cloudflare KV 存储管理后台：使用 Access Token 登录，集中管理 KV 实例与键值数据。': 'Cloudflare KV admin console: sign in with an Access Token to manage KV namespaces and key-value data.',
  // 桌面应用
  'macOS 菜单栏快捷开关 + 系统资源释放工具：一键切换深色模式、隐藏桌面图标/Dock、阻止睡眠、清空废纸篓、屏幕清洁与台前调度；释放内存、刷新 DNS、按白名单预览清理用户缓存；蓝牙设备一键连接/断开；DeepSeek、Kimi、智谱 GLM、OpenRouter 等十余个平台的大模型余额实时查看；还能像 Bartender 一样收纳菜单栏图标。无 Dock 图标、默认不联网不上报，支持在线更新。': 'macOS menu-bar switches and resource release: toggle dark mode, hide desktop icons/Dock, prevent sleep, empty Trash, screen cleaning and Stage Manager; release memory, flush DNS, preview whitelisted cache cleanup; one-click Bluetooth connect/disconnect; live balance checks for DeepSeek, Kimi, GLM, OpenRouter and more; Bartender-style menu-bar organization. No Dock icon, no telemetry by default, with online updates.',
  'Telegram 风格的跨平台私有即时通讯客户端：内置 OpenAI / Claude / Gemini / DeepSeek / Qwen / 火山引擎等 9 种 AI 模型（流式输出、思考过程可视化），EPUB 有声书阅读与 WAV/MP3 音频导出，Word/Excel/PDF/Markdown 全格式预览，自定义视频播放器，内置浏览器与三层视频嗅探。本地 SQLite / 自建 WebSocket / Matrix 三种协议可选，均支持端到端加密，数据主权由你掌控。': 'Telegram-style cross-platform private messenger: 9 built-in AI models (OpenAI, Claude, Gemini, DeepSeek, Qwen, Volcengine and more) with streaming and visible thinking, EPUB audiobooks with WAV/MP3 export, Word/Excel/PDF/Markdown previews, a custom video player, built-in browser with three-layer video sniffing. Local SQLite, self-hosted WebSocket or Matrix, all with end-to-end encryption — your data stays yours.',
  'Markdown 排版主题编辑器：左边写稿、右边实时预览，11 套内置排版主题一键切换，字号/行高/强调色滑杆即调即生效；大纲自动生成并跟随光标，多文档本地保存；一键复制到公众号（计算样式递归内联、根节点转 section），或导出样式内嵌 HTML、Markdown、打印/PDF；纯本地运行零上传，断网可用，附 Tauri 2 桌面壳，中英界面一键切换。': 'Markdown theme editor: write on the left, live preview on the right, 11 built-in themes, adjustable font size/line height/accent, auto outline that follows the cursor, local multi-document saving; one-click copy to WeChat (computed styles inlined), or export styled HTML, Markdown, print/PDF. Fully local, works offline, with a Tauri 2 desktop shell and bilingual UI.',
  '本地优先的桌面 PDF 工作台：合并、重排、拆分、旋转、批注签名、水印、文字提取与离线中英文 OCR、身份证排版、压缩优化等日常文档处理；所有处理都在本机完成，离线也能用，文档不上传任何服务器。': 'Local-first desktop PDF workbench: merge, reorder, split, rotate, annotate and sign, watermark, extract text, offline Chinese/English OCR, ID-card layout and compression. All processing stays on your device and works offline — nothing is uploaded.',
  // Skill 名称（描述较长，英文用产品名 + 关键能力概述）
  '微信附件整理（合规版）': 'WeChat attachment organizer (compliant)',
  '文档审校': 'Document proofreader',
  '研究依据核对': 'Research evidence checker',
  '酒店反偷拍与可疑设备探测': 'Hidden camera & suspicious device scanner',
  '诉讼费用计算器': 'Litigation fee calculator',
  '官网 AI 友好化改造（GEO）': 'AI-friendly website (GEO)',
  '精读一书智能体': 'Book brief agent',
  'AI 供应商切换管家': 'AI provider switcher',
  '办公环境有监控': 'Workplace monitoring check',
  '授权目标漏洞扫描': 'Authorized-target vulnerability scan',
  '权利核查与监测': 'Rights audit & monitoring',
  '侵权线索发现': 'Infringement lead discovery',
  '知识产权侵权线索研判': 'Infringement lead screening',
  '侵权比对与风险评估': 'Infringement comparison & risk assessment',
  '取证固证助手': 'Evidence collection assistant',
  '平台投诉方案': 'Platform complaint playbook',
  '电商平台投诉': 'E-commerce platform complaint',
  '行政保护维权': 'Administrative IP enforcement',
  '知识产权民事诉讼': 'IP civil litigation',
  '刑事维权报案': 'Criminal enforcement report',
  '裁判执行与监测': 'Judgment execution & monitoring',
  '跨境知识产权维权': 'Cross-border IP enforcement',
  '法言法语翻译器': 'Legal language translator',
  // Skill 标签
  '微信': 'WeChat', '文件整理': 'File sorting', '去重': 'Deduplication', '审校': 'Proofreading', '校对': 'Proofing',
  '挑错': 'Error spotting', '依据核对': 'Evidence check', '论证核查': 'Argument check', '口径': 'Consistency',
  '反偷拍': 'Anti-peeping', '网络安全': 'Security', '蓝牙追踪': 'Bluetooth trackers', '服务发现': 'Service discovery',
  '风险报告': 'Risk report', '诉讼费': 'Court fees', '维权成本': 'Enforcement cost', '法院收费': 'Court charges',
  '律师费': 'Legal fees', '公证费': 'Notary fees', 'GEO': 'GEO', 'AI友好化': 'AI-friendly', 'SEO': 'SEO',
  'llms.txt': 'llms.txt', 'JSON-LD': 'JSON-LD', '精读': 'Deep reading', '讲书': 'Book summary',
  '口播稿': 'Voiceover script', '短视频': 'Short video', 'Claude Code': 'Claude Code', 'Codex': 'Codex',
  '供应商切换': 'Provider switching', '模型配置': 'Model config', 'API管理': 'API management',
  '监控自查': 'Monitoring self-check', '企业根证书': 'Enterprise root CA', '隐私保护': 'Privacy',
  '漏洞扫描': 'Vuln scan', 'CVE': 'CVE', '安全巡检': 'Security audit', '缓存投毒': 'Cache poisoning', 'NVD': 'NVD',
  '确权': 'Rights verification', '海关备案': 'Customs recordation', '侵权监测': 'Infringement monitoring',
  '线索发现': 'Lead discovery', '侵权初判': 'Initial assessment', '渠道监测': 'Channel monitoring',
  '侵权研判': 'Lead screening', '风险分级': 'Risk grading', '维权台账': 'Case ledger',
  '侵权比对': 'Comparison', '胜诉评估': 'Win assessment', '抗辩预判': 'Defense forecast',
  '取证': 'Evidence', '固证': 'Preservation', '证据目录': 'Evidence list', '投诉方案': 'Complaint plan',
  '案由': 'Cause of action', '申诉应对': 'Appeal handling', '平台投诉': 'Platform complaint',
  '通知-删除': 'Notice-and-takedown', '下架': 'Takedown', '行政裁决': 'Administrative ruling',
  '行政查处': 'Administrative action', '海关保护': 'Customs protection', '民事诉讼': 'Civil litigation',
  '禁令': 'Injunction', '损害赔偿': 'Damages', '刑事报案': 'Criminal report', '立案标准': 'Filing threshold',
  '刑附民': 'Civil action attached', '强制执行': 'Enforcement', '限高失信': 'Travel ban / blacklist',
  '复发监测': 'Recurrence monitoring', '跨境维权': 'Cross-border', '海关出口': 'Export customs',
  '境外平台': 'Overseas platforms', '法言法语': 'Legal language', '文书改写': 'Document rewriting',
  '白话翻译': 'Plain-language translation',
  // 接口说明（高频通用词句）
  '展开': 'More', '收起': 'Less',
  '根路由，服务健康检查': 'Root route, service health check',
  '接口文档页': 'API documentation page',
  '用户登录，签发 JWT': 'User login, issue JWT',
  '用户注册': 'User registration',
  '查询域名 WHOIS 信息': 'Query domain WHOIS information',
  '发送邮件（含附件上传）': 'Send email (with attachment upload)',
  '获取访问者 IP 及归属地': 'Get visitor IP and geolocation',
  'IP 端口扫描': 'IP port scan',
  '统一登录页': 'Unified sign-in page',
  '清除身份桥接 Cookie': 'Clear identity bridge cookie',
}

const I18nContext = createContext(null)

function detect() {
  try {
    const fromUrl = new URLSearchParams(location.search).get('lang')
    if (fromUrl === 'en' || fromUrl === 'zh') return fromUrl
    const saved = localStorage.getItem(LANG_KEY)
    if (saved === 'en' || saved === 'zh') return saved
  } catch (_) { /* 忽略 */ }
  return /^zh/i.test(navigator.language) ? 'zh' : 'en'
}

export function I18nProvider({ children }) {
  const [lang, setLangState] = useState(detect)
  const value = useMemo(() => {
    const dict = UI[lang] || UI.zh
    return {
      lang,
      setLang(next) {
        const l = next === 'en' ? 'en' : 'zh'
        setLangState(l)
        try { localStorage.setItem(LANG_KEY, l) } catch (_) { /* 忽略 */ }
      },
      t: key => dict[key] ?? UI.zh[key] ?? key,
      tx: text => (lang === 'en' ? (DATA_EN[text] ?? text) : text),
    }
  }, [lang])

  useEffect(() => {
    const en = lang === 'en'
    document.documentElement.lang = en ? 'en' : 'zh-CN'
    const setMeta = (selector, content) => {
      const el = document.querySelector(selector)
      if (el && content) el.setAttribute('content', content)
    }
    document.title = en
      ? 'UNO Tech Hub · Web apps / Desktop / AI Skills / APIs'
      : '不丁科技 门户 · 网页应用 / 桌面端应用 / Skill / API 接口'
    setMeta('meta[name="description"]', en
      ? 'One hub for web apps, desktop clients, one-click installable AI Skills and CORS-enabled APIs.'
      : '不丁科技 一站式入口：网页应用、桌面端应用、可一键安装的 AI Skill 与支持 CORS 的后端接口。')
    setMeta('meta[property="og:title"]', document.title)
    setMeta('meta[property="og:locale"]', en ? 'en_US' : 'zh_CN')
    setMeta('meta[name="twitter:title"]', document.title)
  }, [lang])

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n() {
  const ctx = useContext(I18nContext)
  if (!ctx) throw new Error('useI18n must be used within I18nProvider')
  return ctx
}
