import {
  ArrowLeftRight,
  Briefcase,
  ChartPie,
  LayoutDashboard,
  MessageSquare,
  Wallet,
} from 'lucide-react'

export const NAV_ITEMS = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/cash', label: 'Cash', icon: Wallet, end: false },
  {
    to: '/transactions',
    label: 'Transactions',
    icon: ArrowLeftRight,
    end: false,
  },
  { to: '/spending', label: 'Spending', icon: ChartPie, end: false },
  { to: '/holdings', label: 'Holdings', icon: Briefcase, end: false },
] as const

/** Not built yet: shown disabled so the layout is final. */
export const CHAT_ITEM = { label: 'Chat', icon: MessageSquare } as const
