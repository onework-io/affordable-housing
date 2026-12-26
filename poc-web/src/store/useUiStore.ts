// 前台呈現狀態（分頁、時段、模擬一天、路線、AI 顧問），與資料狀態 useAppStore 分開
import { create } from 'zustand'
import type { LngLat } from '@/types'
import type { Answer } from '@/front/answers'

export type TabId = 'building' | 'units' | 'life' | 'transit' | 'sun' | 'advisor'

export interface RouteDraw {
  from: LngLat
  to: LngLat
  label: string
  /** 0–1：步行動畫進度；null = 整條顯示 */
  progress: number | null
}

export interface AdvisorMsg { role: 'user' | 'assistant'; text: string; title?: string; sub?: string; source?: string; kicker?: string }

interface UiState {
  tab: TabId | null
  /** 時段：一天中的小時（可帶小數）；live = 跟著現在時間 */
  hour: number
  live: boolean
  route: RouteDraw | null
  simOpen: boolean
  advisor: AdvisorMsg[]
  layersOpen: boolean
  answer: Answer | null
  showPills: boolean
  setAnswer: (a: Answer | null) => void
  setShowPills: (v: boolean) => void
  setTab: (t: TabId | null) => void
  setHour: (h: number) => void
  setLive: (v: boolean) => void
  setRoute: (r: RouteDraw | null) => void
  setSimOpen: (v: boolean) => void
  pushAdvisor: (m: AdvisorMsg) => void
  resetAdvisor: () => void
  setLayersOpen: (v: boolean) => void
}

export const taipeiHourNow = () => {
  const d = new Date(Date.now() + 8 * 3600_000)
  return d.getUTCHours() + d.getUTCMinutes() / 60
}

export const useUiStore = create<UiState>((set) => ({
  tab: null,
  hour: taipeiHourNow(),
  live: true,
  route: null,
  simOpen: false,
  advisor: [],
  layersOpen: false,
  answer: null,
  showPills: true,
  setAnswer: (answer) => set({ answer, route: answer?.from && answer.to ? { from: answer.from, to: answer.to, label: answer.label ?? '', progress: null } : null }),
  setShowPills: (showPills) => set({ showPills }),
  setTab: (tab) => set({ tab }),
  setHour: (hour) => set({ hour: ((hour % 24) + 24) % 24, live: false }),
  setLive: (live) => set(live ? { live, hour: taipeiHourNow() } : { live }),
  setRoute: (route) => set({ route }),
  setSimOpen: (simOpen) => set({ simOpen }),
  pushAdvisor: (m) => set((s) => ({ advisor: [...s.advisor, m].slice(-30) })),
  resetAdvisor: () => set({ advisor: [] }),
  setLayersOpen: (layersOpen) => set({ layersOpen }),
}))

export const fmtHour = (h: number) => `${String(Math.floor(h) % 24).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`
export function dayPart(h: number) {
  if (h < 5) return '深夜'
  if (h < 8) return '清晨'
  if (h < 11) return '早上'
  if (h < 13) return '中午'
  if (h < 17) return '下午'
  if (h < 19) return '傍晚'
  return '晚上'
}
