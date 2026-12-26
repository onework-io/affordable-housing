// 時段光線與路線圖層：給 MapView 用
import { AmbientLight, DirectionalLight, LightingEffect } from '@deck.gl/core'
import { ScatterplotLayer, TextLayer } from '@deck.gl/layers'
import { sunPosition } from '@/analysis/sun'
import type { LngLat } from '@/types'
import type { RouteDraw } from '@/store/useUiStore'
import { haversine } from '@/utils/geo'

const LAT = 24.993
const LNG = 121.301

export function sunAt(hour: number) {
  const now = new Date(Date.now() + 8 * 3600_000)
  const h = Math.floor(hour)
  const m = Math.round((hour - h) * 60)
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), h - 8, m))
  return sunPosition(d, LAT, LNG)
}

/** 依太陽高度角決定光線與地圖色調 */
export function timeOfDay(hour: number) {
  const { azimuth, elevation } = sunAt(hour)
  const az = (azimuth * Math.PI) / 180
  const el = (Math.max(elevation, 4) * Math.PI) / 180
  const dir: [number, number, number] = [-Math.sin(az) * Math.cos(el), -Math.cos(az) * Math.cos(el), -Math.sin(el)]
  // 地圖色調：灰階底圖疊在背景色上，以底圖透明度混出白天／黃昏／夜晚
  let map = { bg: '#ecebe8', rasterOpacity: 1, brightMax: 1, building: '#eceef1' }
  let ambient = 1.6
  let sun = 2.2
  let sunColor: [number, number, number] = [255, 248, 236]
  let ambColor: [number, number, number] = [255, 255, 255]
  if (elevation <= -6) {
    map = { bg: '#121a2b', rasterOpacity: 0.5, brightMax: 0.8, building: '#495268' }
    ambient = 0.9
    sun = 0.45
    sunColor = [150, 170, 230]
    ambColor = [160, 178, 230]
  } else if (elevation <= 0) {
    map = { bg: '#4d4559', rasterOpacity: 0.7, brightMax: 0.85, building: '#a39aa9' }
    ambient = 1.15
    sun = 1.0
    sunColor = [255, 176, 128]
    ambColor = [235, 215, 225]
  } else if (elevation <= 15) {
    map = { bg: '#e6d3b0', rasterOpacity: 0.86, brightMax: 1, building: '#efe5d3' }
    ambient = 1.45
    sun = 2.0
    sunColor = [255, 212, 158]
  }
  const effect = new LightingEffect({
    ambient: new AmbientLight({ color: ambColor, intensity: ambient }),
    sun: new DirectionalLight({ color: sunColor, intensity: sun, direction: dir }),
  })
  return { effect, map, elevation, azimuth }
}

/** 點狀步行路線＋行走中的人 */
export function routeLayers(r: RouteDraw | null) {
  if (!r) return []
  const dist = haversine(r.from, r.to) * 1000
  const n = Math.max(8, Math.round(dist / 14))
  const pts: { p: LngLat; i: number }[] = []
  // 略帶弧度，看起來像沿街前進
  const mx = (r.from[0] + r.to[0]) / 2
  const my = (r.from[1] + r.to[1]) / 2
  const nx = -(r.to[1] - r.from[1]) * 0.12
  const ny = (r.to[0] - r.from[0]) * 0.12
  const at = (t: number): LngLat => {
    const a = (1 - t) * (1 - t)
    const b = 2 * (1 - t) * t
    const c = t * t
    return [a * r.from[0] + b * (mx + nx) + c * r.to[0], a * r.from[1] + b * (my + ny) + c * r.to[1]]
  }
  for (let i = 0; i <= n; i++) pts.push({ p: at(i / n), i })
  const prog = r.progress ?? 1
  const out: unknown[] = [
    new ScatterplotLayer<{ p: LngLat; i: number }>({
      id: 'route-dots',
      data: pts,
      getPosition: (d) => d.p,
      getRadius: 4,
      radiusUnits: 'pixels',
      stroked: true,
      getLineColor: [255, 255, 255, 230],
      lineWidthMinPixels: 1.2,
      getFillColor: (d) => (d.i / n <= prog ? [190, 146, 58, 255] : [190, 146, 58, 80]),
      updateTriggers: { getFillColor: [prog] },
      parameters: { depthTest: false } as never,
    }),
    new ScatterplotLayer<LngLat>({
      id: 'route-ends',
      data: [r.from, r.to],
      getPosition: (d) => d,
      getRadius: 7,
      radiusUnits: 'pixels',
      getFillColor: [255, 255, 255],
      getLineColor: [30, 42, 63],
      lineWidthMinPixels: 3,
      stroked: true,
      parameters: { depthTest: false } as never,
    }),
  ]
  if (r.progress != null && r.progress < 1) {
    out.push(
      new ScatterplotLayer<LngLat>({
        id: 'route-walker',
        data: [at(prog)],
        getPosition: (d) => d,
        getRadius: 9,
        radiusUnits: 'pixels',
        getFillColor: [30, 42, 63],
        getLineColor: [214, 184, 117],
        lineWidthMinPixels: 3,
        stroked: true,
        parameters: { depthTest: false } as never,
      }),
    )
  }
  out.push(
    new TextLayer<LngLat>({
      id: 'route-label',
      data: [at(0.5)],
      getPosition: (d) => d,
      getText: () => r.label,
      getSize: 13,
      getColor: [30, 42, 63],
      background: true,
      getBackgroundColor: [255, 255, 255, 235],
      backgroundPadding: [6, 3],
      fontFamily: '"Noto Sans TC", "PingFang TC", sans-serif',
      fontWeight: 700,
      characterSet: 'auto',
      getPixelOffset: [0, -16],
      parameters: { depthTest: false } as never,
    }),
  )
  return out
}
