// 门户卡片图标统一出口：data.js 只存语义 key，渲染时映射为 lucide-react 组件。
// 显式 import（不用 import * ）保证 Vite/Rollup 的 tree-shaking 生效。
import {
  Scale, Compass, CalendarCheck, Wifi, Table2, Clapperboard, UtensilsCrossed,
  BookOpen, Blocks, Link2, Database, SlidersHorizontal, MessageCircle, PenLine,
  FileText, FileSearch, ClipboardList, Camera, Globe2, Shuffle, ScanEye, Search,
  Radio, ScanSearch, ShoppingCart, Landmark, Swords, Siren, ScrollText, Languages,
  CircleHelp, ShieldAlert
} from 'lucide-react'

const ICONS = {
  scale: Scale,
  compass: Compass,
  'calendar-check': CalendarCheck,
  wifi: Wifi,
  table: Table2,
  clapperboard: Clapperboard,
  utensils: UtensilsCrossed,
  book: BookOpen,
  blocks: Blocks,
  link: Link2,
  database: Database,
  sliders: SlidersHorizontal,
  message: MessageCircle,
  pen: PenLine,
  file: FileText,
  'file-search': FileSearch,
  clipboard: ClipboardList,
  camera: Camera,
  globe: Globe2,
  shuffle: Shuffle,
  detective: ScanEye,
  search: Search,
  radio: Radio,
  'scan-search': ScanSearch,
  cart: ShoppingCart,
  landmark: Landmark,
  swords: Swords,
  siren: Siren,
  scroll: ScrollText,
  languages: Languages,
  puzzle: CircleHelp,
  'shield-alert': ShieldAlert
}

export default function AppIcon({ name, size = 22, className, strokeWidth = 1.9 }) {
  const Cmp = ICONS[name] || CircleHelp
  return <Cmp size={size} strokeWidth={strokeWidth} className={className} aria-hidden="true" />
}
