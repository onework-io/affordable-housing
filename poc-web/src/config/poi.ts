import type { PoiCategory } from '@/types'

export const POI_CAT: Record<PoiCategory, { label: string; color: [number, number, number] }> = {
  restaurant: { label: '餐廳', color: [196, 120, 64] },
  attraction: { label: '景點', color: [74, 133, 96] },
  museum: { label: '博物館', color: [116, 96, 150] },
  hotel: { label: '住宿', color: [70, 110, 160] },
  consume: { label: '其他消費', color: [168, 136, 70] },
}
export const POI_CAT_KEYS = Object.keys(POI_CAT) as PoiCategory[]
