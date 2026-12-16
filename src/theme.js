// 深浅主题：对齐官网不丁科技 UI 的 data-theme 机制。
// 存储键与官网一致（zzd-site-theme），同一域名下主站与门户主题保持同步。
import { useEffect, useState } from 'react'

const THEME_KEY = 'zzd-site-theme'
const root = document.documentElement

function preferred() {
  try {
    const saved = localStorage.getItem(THEME_KEY)
    if (saved === 'dark' || saved === 'light') return saved
  } catch (_) { /* 隐私模式忽略 */ }
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function apply(theme) {
  root.setAttribute('data-theme', theme)
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) {
    const bg = getComputedStyle(root).getPropertyValue('--bg').trim()
    if (bg) meta.setAttribute('content', bg)
  }
}

export function useTheme() {
  const [theme, setTheme] = useState(() => preferred())

  useEffect(() => { apply(theme) }, [theme])

  const toggle = () => setTheme(v => (v === 'dark' ? 'light' : 'dark'))
  return { theme, toggle }
}
