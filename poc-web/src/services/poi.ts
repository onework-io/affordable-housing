import type { LngLat, PoiCategory, PoiHit, PoiItem } from '@/types'
import { haversine } from '@/utils/geo'

type Db = { meta: { name: string; built: string; count: number; license: string }; items: PoiItem[] }
let db: Db | null = null

export async function loadPoiDb(): Promise<Db> {
  if (db) return db
  const res = await fetch(`${import.meta.env.BASE_URL}data/poi.json`)
  if (!res.ok) throw new Error(`POI 資料庫載入失敗（${res.status}）`)
  const j = await res.json()
  const f: string[] = j.fields
  const ix = (k: string) => f.indexOf(k)
  const items: PoiItem[] = j.rows.map((r: unknown[]) => {
    const g = (k: string) => (ix(k) >= 0 ? String(r[ix(k)] ?? '') : '')
    return {
      id: g('id'), name: g('name'), cat: g('cat') as PoiCategory, lngLat: [Number(r[ix('lng')]), Number(r[ix('lat')])] as LngLat,
      district: g('district'), addr: g('addr'), tel: g('tel'), cuisine: g('cuisine'), hours: g('hours'), web: g('web'),
      price: g('price'), en: g('en'), src: g('src'), srcUrl: g('srcUrl'), desc: g('desc'),
    }
  })
  db = { meta: { name: j.name, built: j.built, count: j.count, license: j.license }, items }
  return db
}

/** 依中心與半徑（公里）、關鍵字、類別篩選，近到遠排序 */
export function searchPoi(center: LngLat, radiusKm: number, q: string, cat: PoiCategory | null): PoiHit[] {
  if (!db) return []
  const kw = q.trim().toLowerCase()
  const out: PoiHit[] = []
  for (const p of db.items) {
    if (cat && p.cat !== cat) continue
    const d = haversine(center, p.lngLat)
    if (d > radiusKm) continue
    if (kw && !`${p.name} ${p.cuisine} ${p.addr} ${p.district} ${p.en}`.toLowerCase().includes(kw)) continue
    out.push({ ...p, distanceKm: d })
  }
  return out.sort((a, b) => a.distanceKm - b.distanceKm)
}
