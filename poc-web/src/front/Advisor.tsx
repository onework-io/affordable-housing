// AI 顧問：建議問題與打字提問皆在頁面內計算（關鍵字對應），不連外部 AI 服務
import { useEffect, useRef, useState } from 'react'
import { useUiStore } from '@/store/useUiStore'
import { useAppStore } from '@/store/useAppStore'
import { CHIPS, focus, routeQuestion, type Answer } from './answers'
import { loadPlaces, placesReady as placesReadyNow } from '@/services/places'
import { IconSend } from './icons'

export function Advisor() {
  const msgs = useUiStore((u) => u.advisor)
  const push = useUiStore((u) => u.pushAdvisor)
  const setAnswer = useUiStore((u) => u.setAnswer)
  const setTab = useUiStore((u) => u.setTab)
  const selected = useAppStore((s) => s.selectedCommunityId)
  const [text, setText] = useState('')
  const endRef = useRef<HTMLDivElement>(null)
  useEffect(() => { loadPlaces().catch(console.error) }, [])
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }) }, [msgs.length])

  const show = (q: string, a: Answer) => {
    push({ role: 'user', text: q })
    push({ role: 'assistant', text: a.detail ?? '', title: a.title, sub: a.sub, source: a.source, kicker: a.kicker })
    if (a.from && a.to) setAnswer({ ...a })
    else setAnswer(null)
    if (a.tab) setTimeout(() => setTab(a.tab!), 900)
  }

  const ask = (q: string) => {
    q = q.trim()
    if (!q) return
    setText('')
    const local = routeQuestion(q)
    if (local) return show(q, local)
    push({ role: 'user', text: q })
    push({ role: 'assistant', text: '這題我還不會算。可以試試下面的問題，或問「藥局在哪」「附近有拉麵嗎」「公車可以到哪」。' })
  }

  return (
    <div className="flex h-full flex-col" data-testid="advisor">
      <div className="px-5 pb-2 pt-1">
        <h3 className="serif text-[26px] font-bold text-ink">歡迎回來</h3>
        <p className="text-sm text-ink-muted">想先知道{focus().name}附近的什麼，直接問我。</p>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-2" key={selected ?? ''}>
        {msgs.length === 0 && (
          <div className="rounded-2xl bg-paper px-4 py-3 text-[13px] leading-relaxed text-ink-muted">
            距離用真實設施位置計算（OpenStreetMap），會在地圖上畫出步行路線。也可以直接打字問，例如「藥局在哪」。
          </div>
        )}
        {msgs.map((m, k) =>
          m.role === 'user' ? (
            <div key={k} className="flex justify-end"><span className="max-w-[80%] rounded-2xl rounded-br-md bg-brand px-3.5 py-2 text-sm text-white">{m.text}</span></div>
          ) : (
            <div key={k} className="max-w-[92%]">
              {m.kicker && <div className="mb-0.5 text-[11px] tracking-[0.12em] text-gold">{m.kicker}</div>}
              {m.title && <div className="serif text-[20px] font-bold leading-snug text-ink">{m.title}</div>}
              {m.sub && <div className="mt-0.5 text-sm text-ink">{m.sub}</div>}
              {m.text && <div className="mt-1 whitespace-pre-wrap text-[13px] leading-relaxed text-ink-muted">{m.text}</div>}
              {m.source && <div className="mt-1 text-[10px] leading-snug text-ink-faint">{m.source}</div>}
            </div>
          ),
        )}
        <div ref={endRef} />
      </div>
      <div className="no-scrollbar flex gap-2 overflow-x-auto px-5 pb-2 pt-1">
        {CHIPS.map((c) => (
          <button key={c.q} className="shrink-0 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-[12px] text-ink hover:border-gold" onClick={() => (placesReadyNow() ? show(c.q, c.run()) : ask(c.q))} data-testid="advisor-chip">
            {c.q}
          </button>
        ))}
      </div>
      <form className="mx-4 mb-3 flex items-center gap-2 rounded-full border border-slate-200 bg-white py-1 pl-4 pr-1" onSubmit={(e) => { e.preventDefault(); ask(text) }}>
        <input className="min-w-0 flex-1 bg-transparent text-sm outline-none" placeholder="直接問，例如「附近有拉麵嗎」" value={text} onChange={(e) => setText(e.target.value)} data-testid="advisor-input" />
        <button className="grid h-9 w-9 place-items-center rounded-full bg-brand text-white disabled:bg-slate-300" disabled={!text.trim()} aria-label="送出"><IconSend /></button>
      </form>
    </div>
  )
}
