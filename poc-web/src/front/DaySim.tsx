// 模擬一天：從社區出門，依時段走到真實的早餐店、車站、餐廳、學校、市場、公園、超商
import { useEffect, useMemo, useRef, useState } from 'react'
import { useAppStore } from '@/store/useAppStore'
import { fmtHour, dayPart, useUiStore } from '@/store/useUiStore'
import { nearest, placesReady, type PlaceHit } from '@/services/places'
import { searchPoi } from '@/services/poi'
import { focus, nearestBus } from './answers'
import { walk, WALK_NOTE } from '@/utils/walk'
import type { LngLat } from '@/types'
import { IconClose, IconPause, IconPlay } from './icons'

interface Step { h: number; what: string; name: string; to: LngLat; d: number }

function buildSteps(): Step[] {
  const f = focus()
  const used = new Set<number>()
  const pick = (p: PlaceHit | undefined) => { if (p) used.add(p.id); return p }
  const out: Step[] = []
  const add = (h: number, what: string, p?: { name: string; lngLat: LngLat; distanceKm: number }) => p && out.push({ h, what, name: p.name, to: p.lngLat, d: p.distanceKm })
  add(7.2, '早餐', pick(nearest(f.lngLat, ['food'], 1, { maxKm: 1.2, kw: /早餐|早午餐|豆漿|美而美|麥味登|弘爺|拉亞|蛋餅/ })[0] ?? nearest(f.lngLat, ['conv'], 1, { maxKm: 1 })[0]))
  const rail = nearest(f.lngLat, ['rail'], 1, { maxKm: 2 })[0]
  const bus = nearestBus(f.lngLat)
  if (rail) add(8, '出門搭車', rail)
  else if (bus) add(8, '出門搭公車', { name: `${bus.name}站`, lngLat: bus.lngLat, distanceKm: bus.distanceKm })
  const lunch = searchPoi(f.lngLat, 1.2, '', 'restaurant')[0]
  add(12.2, '午餐', lunch ?? pick(nearest(f.lngLat, ['food'], 1, { maxKm: 1.2, exclude: used })[0]))
  add(16, '接小孩放學', pick(nearest(f.lngLat, ['school', 'kinder'], 1, { maxKm: 2 })[0]))
  add(18.6, '下班買菜', pick(nearest(f.lngLat, ['market', 'grocery'], 1, { maxKm: 2 })[0]))
  add(20.5, '飯後散步', pick(nearest(f.lngLat, ['park'], 1, { maxKm: 1.5 })[0]))
  add(22.9, '宵夜', pick(nearest(f.lngLat, ['conv'], 1, { maxKm: 1, exclude: used })[0]))
  return out
}

export function DaySim() {
  const open = useUiStore((u) => u.simOpen)
  const setOpen = useUiStore((u) => u.setSimOpen)
  const setHour = useUiStore((u) => u.setHour)
  const setLive = useUiStore((u) => u.setLive)
  const setRoute = useUiStore((u) => u.setRoute)
  const setAnswer = useUiStore((u) => u.setAnswer)
  const flyTo = useAppStore((s) => s.flyTo)
  const selected = useAppStore((s) => s.selectedCommunityId)
  const [i, setI] = useState(0)
  const [playing, setPlaying] = useState(true)
  const raf = useRef(0)
  const steps = useMemo(() => (open && placesReady() ? buildSteps() : []), [open, selected])
  const st = steps[i]

  // 進入步驟：調時段、飛到範圍、播放步行動畫
  useEffect(() => {
    if (!open || !st) return
    const f = focus()
    setAnswer(null)
    setHour(st.h)
    const pad = 0.0006
    flyTo({ bounds: [[Math.min(f.lngLat[0], st.to[0]) - pad, Math.min(f.lngLat[1], st.to[1]) - pad], [Math.max(f.lngLat[0], st.to[0]) + pad, Math.max(f.lngLat[1], st.to[1]) + pad]] })
    const label = `${st.name}・走 ${walk(st.d).minutes} 分`
    const t0 = performance.now()
    const dur = 2600
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / dur)
      setRoute({ from: f.lngLat, to: st.to, label, progress: p < 1 ? p : null })
      if (p < 1) raf.current = requestAnimationFrame(tick)
    }
    cancelAnimationFrame(raf.current)
    raf.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf.current)
  }, [open, i, st?.name]) // eslint-disable-line react-hooks/exhaustive-deps

  // 自動播放
  useEffect(() => {
    if (!open || !playing || !steps.length) return
    const id = setTimeout(() => setI((x) => (x + 1) % steps.length), 4800)
    return () => clearTimeout(id)
  }, [open, playing, i, steps.length])

  useEffect(() => { if (open) { setI(0); setPlaying(true) } }, [open])
  useEffect(() => {
    document.body.classList.toggle('answering', open)
    return () => document.body.classList.remove('answering')
  }, [open])

  if (!open) return null
  const close = () => { setOpen(false); setRoute(null); setLive(true) }
  if (!steps.length)
    return (
      <div className="pointer-events-auto absolute inset-x-3 bottom-[84px] z-30 rounded-3xl bg-white/95 p-4 text-sm shadow-float md:left-auto md:right-6 md:w-[420px]">
        設施資料載入中…<button className="ml-3 text-gold underline" onClick={close}>關閉</button>
      </div>
    )
  const w = walk(st.d)
  return (
    <div className="pointer-events-auto absolute inset-x-3 bottom-[84px] z-30 rounded-3xl border border-white/80 bg-white/95 p-4 shadow-float backdrop-blur md:bottom-[100px] md:left-auto md:right-6 md:w-[440px]" data-testid="day-sim">
      <div className="flex items-start justify-between">
        <div>
          <div className="text-[11px] font-medium tracking-[0.18em] text-gold">模擬一天・從{focus().name}出門</div>
          <div className="serif mt-1 flex items-baseline gap-2 text-ink">
            <span className="text-[34px] font-bold leading-none tabular-nums">{fmtHour(st.h)}</span>
            <span className="text-sm text-ink-muted">{dayPart(st.h)}</span>
          </div>
        </div>
        <button className="grid h-8 w-8 place-items-center rounded-full text-ink-muted hover:bg-brand-soft" onClick={close} aria-label="關閉模擬"><IconClose /></button>
      </div>
      <div className="mt-2 text-[15px] text-ink">
        {st.what}・<b>{st.name}</b>
      </div>
      <div className="text-sm text-ink-muted">走 {w.minutes} 分鐘（約 {w.meters.toLocaleString()} 公尺）</div>
      {/* 時間軸 */}
      <div className="mt-3 flex items-center gap-3">
        <button className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand text-white" onClick={() => setPlaying(!playing)} aria-label={playing ? '暫停' : '播放'} data-testid="sim-play">
          {playing ? <IconPause /> : <IconPlay />}
        </button>
        <div className="relative flex-1">
          <div className="absolute left-0 right-0 top-1/2 h-px -translate-y-1/2 bg-slate-200" />
          <div className="relative flex justify-between">
            {steps.map((x, k) => (
              <button key={k} title={`${fmtHour(x.h)} ${x.what}`} onClick={() => { setPlaying(false); setI(k) }} className={`h-3 w-3 rounded-full border-2 transition ${k === i ? 'scale-125 border-gold bg-gold' : k < i ? 'border-gold bg-white' : 'border-slate-300 bg-white'}`} />
            ))}
          </div>
          <div className="mt-1 flex justify-between text-[10px] text-ink-faint">
            <span>早上</span><span>中午</span><span>下午</span><span>晚上</span>
          </div>
        </div>
      </div>
      <p className="mt-2 text-[10px] leading-snug text-ink-faint">地點為真實設施（© OpenStreetMap、桃園市觀光旅遊局）；{WALK_NOTE}光線依當天太陽位置變化。</p>
    </div>
  )
}
