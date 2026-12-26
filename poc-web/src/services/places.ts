// 生活設施（真實資料）：OpenStreetMap 設施點，由打包的 OpenMapTiles z14 圖磚擷取（public/data/places.json）。
import type { LngLat } from '@/types'
import { haversine } from '@/utils/geo'

export type PlaceCat =
  | 'rail' | 'busst' | 'bike' | 'conv' | 'grocery' | 'market' | 'hospital' | 'clinic' | 'pharmacy'
  | 'school' | 'kinder' | 'college' | 'park' | 'public' | 'police' | 'food' | 'bank'
export interface Place { id: number; name: string; cat: PlaceCat; sub: string; lngLat: LngLat }
export interface PlaceHit extends Place { distanceKm: number }

export const PLACE_CAT: Record<PlaceCat, { label: string; short: string }> = {
  rail: { label: '捷運／火車站', short: '車站' },
  busst: { label: '轉運站', short: '轉運站' },
  bike: { label: 'YouBike', short: 'YouBike' },
  conv: { label: '便利商店', short: '超商' },
  grocery: { label: '超市', short: '超市' },
  market: { label: '傳統市場', short: '市場' },
  hospital: { label: '醫院', short: '醫院' },
  clinic: { label: '診所', short: '診所' },
  pharmacy: { label: '藥局', short: '藥局' },
  school: { label: '學校', short: '學校' },
  kinder: { label: '幼兒園', short: '幼兒園' },
  college: { label: '大專院校', short: '大學' },
  park: { label: '公園', short: '公園' },
  public: { label: '公共設施', short: '公共' },
  police: { label: '派出所', short: '派出所' },
  food: { label: '餐飲', short: '餐飲' },
  bank: { label: '銀行', short: '銀行' },
}

let places: Place[] = []
let source = ''
let loading: Promise<Place[]> | null = null

export function loadPlaces(): Promise<Place[]> {
  if (places.length) return Promise.resolve(places)
  loading ??= fetch(`${import.meta.env.BASE_URL}data/places.json`)
    .then((r) => {
      if (!r.ok) throw new Error(`設施資料載入失敗（${r.status}）`)
      return r.json()
    })
    .then((j) => {
      source = j.source
      places = (j.rows as [string, PlaceCat, string, number, number][]).map((r, i) => ({ id: i, name: r[0], cat: r[1], sub: r[2], lngLat: [r[3], r[4]] as LngLat }))
      return places
    })
  return loading
}
export const placesReady = () => places.length > 0
export const placesSource = () => source

/** 依類別找最近的 n 處（可加名稱關鍵字） */
export function nearest(from: LngLat, cats: PlaceCat[], n = 1, opts: { kw?: RegExp; maxKm?: number; exclude?: Set<number> } = {}): PlaceHit[] {
  const out: PlaceHit[] = []
  for (const p of places) {
    if (!cats.includes(p.cat)) continue
    if (opts.kw && !opts.kw.test(p.name)) continue
    if (opts.exclude?.has(p.id)) continue
    const d = haversine(from, p.lngLat)
    if (opts.maxKm != null && d > opts.maxKm) continue
    out.push({ ...p, distanceKm: d })
  }
  return out.sort((a, b) => a.distanceKm - b.distanceKm).slice(0, n)
}

export function countWithin(from: LngLat, cats: PlaceCat[], km: number) {
  let n = 0
  for (const p of places) if (cats.includes(p.cat) && haversine(from, p.lngLat) <= km) n++
  return n
}
