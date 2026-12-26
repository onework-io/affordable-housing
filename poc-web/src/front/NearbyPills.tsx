// 地圖上的設施膠囊標籤：每一類最近一處，標「走幾分」（參考影片的呈現方式）
import { useEffect, useRef, useState } from 'react'
import maplibregl from 'maplibre-gl'
import { mapHolder } from '@/components/MapView'
import { useAppStore } from '@/store/useAppStore'
import { useUiStore } from '@/store/useUiStore'
import { loadPlaces, nearest, PLACE_CAT, type PlaceCat } from '@/services/places'
import { focus, nearestBus, type Answer } from './answers'
import { walk, walkLong, WALK_NOTE } from '@/utils/walk'
import type { LngLat } from '@/types'

const SHOW: { cats: PlaceCat[]; glyph: string; kicker: string }[] = [
  { cats: ['rail'], glyph: '捷', kicker: '最近的車站' },
  { cats: ['conv'], glyph: '超', kicker: '最近的便利商店' },
  { cats: ['market', 'grocery'], glyph: '菜', kicker: '最近的市場／超市' },
  { cats: ['hospital'], glyph: '醫', kicker: '最近的醫院' },
  { cats: ['school'], glyph: '學', kicker: '最近的學校' },
  { cats: ['park'], glyph: '園', kicker: '最近的公園' },
  { cats: ['bike'], glyph: '單', kicker: '最近的 YouBike' },
]

export function NearbyPills() {
  const ready = useAppStore((s) => s.ready)
  const selected = useAppStore((s) => s.selectedCommunityId)
  const busStops = useAppStore((s) => s.busStops)
  const buildingView = useAppStore((s) => s.buildingViewId)
  const show = useUiStore((u) => u.showPills)
  const answer = useUiStore((u) => u.answer)
  const setAnswer = useUiStore((u) => u.setAnswer)
  const [placesOk, setPlacesOk] = useState(false)
  const [zoomOk, setZoomOk] = useState(true)
  const markers = useRef<{ m: maplibregl.Marker; el: HTMLDivElement; to: LngLat }[]>([])

  useEffect(() => { loadPlaces().then(() => setPlacesOk(true)).catch(console.error) }, [])

  useEffect(() => {
    const map = mapHolder.map
    if (!map) return
    const z = () => setZoomOk(map.getZoom() >= 14.6)
    map.on('zoomend', z)
    z()
    return () => { map.off('zoomend', z) }
  }, [ready])

  useEffect(() => {
    for (const x of markers.current) x.m.remove()
    markers.current = []
    const map = mapHolder.map
    if (!map || !placesOk || !show || buildingView) return
    const f = focus()
    const items: { name: string; glyph: string; lngLat: LngLat; d: number; a: Answer }[] = []
    for (const k of SHOW) {
      const p = nearest(f.lngLat, k.cats, 1, { maxKm: 1.6 })[0]
      if (!p) continue
      items.push({ name: p.name, glyph: k.glyph, lngLat: p.lngLat, d: p.distanceKm, a: { kicker: k.kicker, title: p.name, sub: walkLong(p.distanceKm), detail: `${PLACE_CAT[p.cat].label}・從${f.name}出發`, source: `設施位置 © OpenStreetMap；${WALK_NOTE}`, from: f.lngLat, to: p.lngLat, label: `${p.name}・走 ${walk(p.distanceKm).minutes} 分` } })
    }
    const b = nearestBus(f.lngLat)
    if (b && b.distanceKm < 1.2)
      items.push({ name: b.name, glyph: '公', lngLat: b.lngLat, d: b.distanceKm, a: { kicker: '最近的公車站', title: b.name, sub: walkLong(b.distanceKm), detail: `經過 ${b.routes.length} 條路線`, source: `站牌位置 © OpenStreetMap；${WALK_NOTE}`, from: f.lngLat, to: b.lngLat, label: `${b.name}・走 ${walk(b.distanceKm).minutes} 分` } })
    for (const it of items) {
      const el = document.createElement('div')
      el.className = 'place-pill'
      el.dataset.testid = 'place-pill'
      const ic = document.createElement('span'); ic.className = 'ic'; ic.textContent = it.glyph
      const nm = document.createElement('span'); nm.textContent = it.name.length > 9 ? `${it.name.slice(0, 9)}…` : it.name
      const w = document.createElement('span'); w.className = 'w'; w.textContent = `走 ${walk(it.d).minutes} 分`
      el.append(ic, nm, w)
      el.addEventListener('click', (ev) => { ev.stopPropagation(); setAnswer(it.a) })
      const m = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat(it.lngLat).addTo(map)
      markers.current.push({ m, el, to: it.lngLat })
    }
    return () => { for (const x of markers.current) x.m.remove(); markers.current = [] }
  }, [placesOk, selected, busStops, show, ready, buildingView, setAnswer])

  // 縮太遠時隱藏；目前回答的目的地高亮
  useEffect(() => {
    for (const x of markers.current) {
      x.el.style.display = zoomOk ? '' : 'none'
      const hl = !!answer?.to && answer.to[0] === x.to[0] && answer.to[1] === x.to[1]
      x.el.classList.toggle('hl', hl)
    }
  }, [zoomOk, answer, placesOk, selected, show])
  return null
}
