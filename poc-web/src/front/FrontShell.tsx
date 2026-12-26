// 前台外框：全螢幕地圖＋上方品牌與時段、下方分頁列、分頁內容（手機為底部抽屜、桌機為左側浮動面板）
import { Suspense, lazy, useEffect, useState, type ReactNode } from 'react'
import { useAppStore, selectedCommunity } from '@/store/useAppStore'
import { useUiStore, fmtHour, dayPart, taipeiHourNow, type TabId } from '@/store/useUiStore'
import { MapView } from '@/components/MapView'
import { PanoramaModal } from '@/components/PanoramaModal'
import { CompareBar, CompareModal } from '@/components/Compare'
import { CommunityCard, NearbyCard, SunlightCard, ViewshedCard } from '@/components/RightPanel'
import { FacilitiesSection, FilterSection, InCircleSection, LifeCircleSection } from '@/components/LeftPanel'
import { PoiSearch } from '@/components/PoiSearch'
import { useAuth } from '@/admin/auth'
import { useAdminStore } from '@/admin/adminStore'
import { NearbyPills } from './NearbyPills'
import { DaySim } from './DaySim'
import { Advisor } from './Advisor'
import { CHIPS, focus, answerBus, answerTransit } from './answers'
import { loadPlaces, nearest, PLACE_CAT, placesReady, type PlaceCat } from '@/services/places'
import { walk, WALK_NOTE, walkLong } from '@/utils/walk'
import { IconBuilding, IconChat, IconClose, IconLife, IconSun, IconTransit, IconUnits, IconWalk } from './icons'
import { sunAt } from './scene'

const BuildingViewer = lazy(() => import('@/components/BuildingViewer'))
// 錄製操作影片用（網址帶 ?demo）
if (new URLSearchParams(location.search).has('demo')) Object.assign(window, { __ui: useUiStore, __app: useAppStore })

const TABS: { id: TabId; label: string; title: string; icon: () => JSX.Element }[] = [
  { id: 'building', label: '建築物', title: '建築物', icon: IconBuilding },
  { id: 'units', label: '房源', title: '房源與條件', icon: IconUnits },
  { id: 'life', label: '生活機能', title: '生活機能', icon: IconLife },
  { id: 'transit', label: '交通', title: '交通', icon: IconTransit },
  { id: 'sun', label: '日照', title: '日照與時段', icon: IconSun },
  { id: 'advisor', label: '顧問', title: 'AI 看屋顧問', icon: IconChat },
]

export function FrontShell() {
  const ready = useAppStore((s) => s.ready)
  const buildingViewId = useAppStore((s) => s.buildingViewId)
  const tab = useUiStore((u) => u.tab)
  const live = useUiStore((u) => u.live)

  // 時段同步：跟著現在時間（每分鐘更新）
  useEffect(() => {
    if (!live) return
    const id = setInterval(() => useUiStore.setState({ hour: taipeiHourNow() }), 60_000)
    return () => clearInterval(id)
  }, [live])
  useEffect(() => { loadPlaces().catch(console.error) }, [])

  return (
    <div className="relative h-full overflow-hidden bg-paper">
      <div className="absolute inset-0">{ready ? <MapView /> : <Loading />}</div>
      {ready && <NearbyPills />}
      {buildingViewId && (
        <div className="absolute inset-0 z-20">
          <Suspense fallback={<div className="grid h-full place-items-center bg-paper text-ink-muted">載入單棟檢視…</div>}>
            <BuildingViewer key={buildingViewId} />
          </Suspense>
        </div>
      )}
      <TopBar />
      {!buildingViewId && <div className="pointer-events-none absolute inset-x-0 bottom-[84px] z-10 flex justify-center md:bottom-[100px]"><div className="pointer-events-auto"><CompareBar /></div></div>}
      {tab && <Sheet tab={tab} />}
      <AnswerCard />
      <DaySim />
      <TabBar />
      <PanoramaModal />
      <CompareModal />
    </div>
  )
}

function Loading() {
  return (
    <div className="grid h-full place-items-center">
      <div className="text-center">
        <div className="serif text-2xl font-bold text-ink">可負擔住宅</div>
        <div className="mt-1 text-[11px] tracking-[0.3em] text-gold">TAOYUAN · AFFORDABLE HOME</div>
        <div className="mt-4 text-sm text-ink-muted">載入中…</div>
      </div>
    </div>
  )
}

function TopBar() {
  const hour = useUiStore((u) => u.hour)
  const live = useUiStore((u) => u.live)
  const setHour = useUiStore((u) => u.setHour)
  const setLive = useUiStore((u) => u.setLive)
  const setSimOpen = useUiStore((u) => u.setSimOpen)
  const simOpen = useUiStore((u) => u.simOpen)
  const [timeOpen, setTimeOpen] = useState(false)
  const user = useAuth((s) => s.user)
  const logout = useAuth((s) => s.logout)
  const c = useAppStore(selectedCommunity)
  const el = sunAt(hour).elevation
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-start justify-between gap-2 p-3 md:p-4" style={{ paddingTop: 'max(12px, env(safe-area-inset-top))' }}>
      <div className="pointer-events-auto whitespace-nowrap rounded-2xl border border-white/80 bg-white/90 px-3.5 py-2 shadow-float backdrop-blur md:px-4">
        <div className="serif text-[17px] font-bold leading-tight tracking-wide text-ink md:text-[19px]">可負擔住宅<span className="ml-1.5 text-[12px] font-medium text-ink-muted md:text-[13px]">三維圖台</span></div>
        <div className="text-[8.5px] font-medium tracking-[0.2em] text-gold md:text-[9.5px] md:tracking-[0.28em]">TAOYUAN · AFFORDABLE HOME</div>
      </div>
      <div className="pointer-events-auto flex flex-col items-end gap-2">
        <div className="flex items-center gap-2">
          <button
            className="flex items-center gap-2 whitespace-nowrap rounded-full border border-white/80 bg-white/90 px-3 py-2 text-[13px] shadow-float backdrop-blur"
            onClick={() => setTimeOpen(!timeOpen)}
            data-testid="clock-btn"
            title="時段：調整光線與陰影"
          >
            <span className={`inline-block h-2 w-2 rounded-full ${live ? 'bg-emerald-500' : 'bg-gold'}`} />
            <b className="tabular-nums text-ink">{fmtHour(hour)}</b>
            <span className="text-ink-muted">{el > 0 ? '☀' : '☾'}<span className="ml-1 hidden sm:inline">{dayPart(hour)}</span></span>
          </button>
          <button className={`hidden rounded-full px-3.5 py-2 text-[13px] font-medium shadow-float sm:block ${simOpen ? 'bg-gold text-white' : 'bg-brand text-white'}`} onClick={() => setSimOpen(!simOpen)} data-testid="sim-btn">
            模擬一天
          </button>
          <div className="hidden items-center gap-1 rounded-full border border-white/80 bg-white/90 px-1.5 py-1 text-[12px] shadow-float backdrop-blur lg:flex">
            <a href="#/admin" data-testid="to-admin" className="rounded-full px-2.5 py-1 text-ink hover:bg-brand-soft">後台管理</a>
            {user && (
              <button className="rounded-full px-2.5 py-1 text-ink-muted hover:bg-brand-soft" data-testid="front-logout" onClick={() => { useAdminStore.getState().log('登出系統', user.account); logout() }}>
                登出
              </button>
            )}
          </div>
        </div>
        {timeOpen && (
          <div className="w-72 rounded-2xl border border-white/80 bg-white/95 p-3 text-xs shadow-float backdrop-blur" data-testid="clock-panel">
            <div className="flex items-baseline justify-between">
              <span className="serif text-2xl font-bold text-ink tabular-nums">{fmtHour(hour)}</span>
              <span className="text-ink-muted">太陽高度 {Math.round(el)}°</span>
            </div>
            <input type="range" min={0} max={23.75} step={0.25} value={hour} onChange={(e) => setHour(+e.target.value)} className="mt-2 w-full accent-gold" data-testid="clock-slider" />
            <div className="flex justify-between text-[10px] text-ink-faint"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div>
            <div className="mt-2 flex gap-2">
              <button className="flex-1 rounded-full border border-slate-200 py-1.5 hover:bg-brand-soft" onClick={() => setLive(true)}>回到現在</button>
              <button className="flex-1 rounded-full bg-brand py-1.5 text-white" onClick={() => { setTimeOpen(false); setSimOpen(true) }}>模擬一天</button>
            </div>
            <p className="mt-2 text-[10px] leading-snug text-ink-faint">光線與地圖色調依{c ? c.name : '基地'}當天的太陽位置計算；預設跟著現在時間同步。</p>
          </div>
        )}
      </div>
    </div>
  )
}

function TabBar() {
  const tab = useUiStore((u) => u.tab)
  const setTab = useUiStore((u) => u.setTab)
  return (
    <nav className="absolute inset-x-0 bottom-0 z-40 border-t border-slate-200/80 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:inset-x-auto md:bottom-5 md:left-1/2 md:-translate-x-1/2 md:rounded-full md:border md:border-white/80 md:px-2 md:shadow-float" data-testid="tabbar">
      <div className="flex">
        {TABS.map((t) => {
          const on = tab === t.id
          const Icon = t.icon
          if (t.id === 'advisor')
            return (
              <button key={t.id} data-testid={`tab-${t.id}`} onClick={() => setTab(on ? null : t.id)} className="flex flex-1 items-center justify-center px-1.5 py-2 md:flex-none md:px-2">
                <span className={`flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-2 text-[12px] font-medium md:gap-1.5 md:px-3 md:text-[13px] ${on ? 'bg-gold text-white' : 'bg-brand text-white'}`}>
                  <Icon />
                  <span className="hidden sm:inline">專屬顧問</span>
                  <span className="sm:hidden">顧問</span>
                </span>
              </button>
            )
          return (
            <button key={t.id} data-testid={`tab-${t.id}`} onClick={() => setTab(on ? null : t.id)} className={`relative flex flex-1 flex-col items-center gap-0.5 px-1 py-2 text-[11px] md:flex-none md:flex-row md:gap-1.5 md:px-3.5 md:text-[13px] ${on ? 'text-ink' : 'text-ink-muted hover:text-ink'}`}>
              <Icon />
              <span className={on ? 'font-bold' : ''}>{t.label}</span>
              {on && <span className="absolute bottom-0.5 h-1 w-1 rounded-full bg-gold md:bottom-0" />}
            </button>
          )
        })}
      </div>
    </nav>
  )
}

function Sheet({ tab }: { tab: TabId }) {
  const setTab = useUiStore((u) => u.setTab)
  const t = TABS.find((x) => x.id === tab)!
  const c = useAppStore(selectedCommunity)
  return (
    <section
      className="sheet absolute inset-x-0 bottom-[60px] z-30 flex max-h-[62%] flex-col rounded-t-[28px] border border-white/80 bg-white/97 shadow-float backdrop-blur md:bottom-[92px] md:left-4 md:right-auto md:top-[92px] md:max-h-none md:w-[400px] md:rounded-[28px]"
      style={{ background: 'rgba(255,255,255,.97)' }}
      data-testid={`sheet-${tab}`}
    >
      <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-slate-200 md:hidden" />
      <header className="flex items-center justify-between px-5 pb-1 pt-3">
        <div>
          <div className="text-[10px] font-medium tracking-[0.22em] text-gold">{c ? c.name : '桃園市可負擔住宅'}</div>
          <h2 className="serif text-[20px] font-bold text-ink">{t.title}</h2>
        </div>
        <button className="grid h-8 w-8 place-items-center rounded-full text-ink-muted hover:bg-brand-soft" onClick={() => setTab(null)} aria-label="收合"><IconClose /></button>
      </header>
      <div className={`min-h-0 flex-1 ${tab === 'advisor' ? 'flex flex-col' : 'overflow-y-auto pb-3'}`}>
        <TabContent tab={tab} />
      </div>
    </section>
  )
}

function TabContent({ tab }: { tab: TabId }) {
  const c = useAppStore(selectedCommunity)
  const towerLabel = (id: string) => c?.towers.find((t) => t.id === id)?.label ?? ''
  switch (tab) {
    case 'building':
      return c ? (<><CommunityCard /><ViewshedCard towerLabel={towerLabel} /></>) : <CommunityPicker />
    case 'units':
      return (<><FilterSection /><InCircleSection /></>)
    case 'life':
      return (<><NearestList kind="life" /><LifeCircleSection /><NearbyCard /><PoiSearch /><FacilitiesSection /></>)
    case 'transit':
      return (<><NearestList kind="transit" /><TransitExtras /></>)
    case 'sun':
      return c ? (<><TimeOfDayCard /><SunlightCard towerLabel={towerLabel} /></>) : (<><TimeOfDayCard /><CommunityPicker hint="選一個社區做日照分析" /></>)
    case 'advisor':
      return <Advisor />
  }
}

function CommunityPicker({ hint }: { hint?: string }) {
  const communities = useAppStore((s) => s.communities)
  const onSale = useAppStore((s) => s.onSaleCounts)
  const select = useAppStore((s) => s.selectCommunity)
  return (
    <div className="space-y-2 px-5 py-2">
      <p className="text-sm text-ink-muted">{hint ?? '選一個社區，看建物、房源與周邊。也可以直接點地圖上的社區標籤或 3D 建物。'}</p>
      {communities.map((x) => (
        <button key={x.id} onClick={() => select(x.id)} className="flex w-full items-center justify-between rounded-2xl border border-slate-100 bg-paper px-4 py-3 text-left hover:border-gold">
          <span>
            <span className="serif block text-[15px] font-bold text-ink">{x.name}</span>
            <span className="text-[11px] text-ink-muted">{x.district}・地上 {x.floorsAbove} 層</span>
          </span>
          <span className="text-right text-[11px] text-ink-muted">銷售中<b className="ml-1 text-base text-gold">{onSale[x.id] ?? 0}</b> 戶</span>
        </button>
      ))}
    </div>
  )
}

const LIFE_ROWS: { cats: PlaceCat[]; label: string }[] = [
  { cats: ['conv'], label: '便利商店' },
  { cats: ['market', 'grocery'], label: '市場／超市' },
  { cats: ['hospital'], label: '醫院' },
  { cats: ['clinic'], label: '診所' },
  { cats: ['pharmacy'], label: '藥局' },
  { cats: ['school'], label: '學校' },
  { cats: ['kinder'], label: '幼兒園' },
  { cats: ['park'], label: '公園' },
  { cats: ['bank'], label: '銀行' },
  { cats: ['police'], label: '派出所' },
]
const TRANSIT_ROWS: { cats: PlaceCat[]; label: string }[] = [
  { cats: ['rail'], label: '捷運／火車站' },
  { cats: ['busst'], label: '轉運站' },
  { cats: ['bike'], label: 'YouBike' },
]

/** 「算距離」：每一類最近一處＋步行分鐘，點選即在地圖畫出路線 */
function NearestList({ kind }: { kind: 'life' | 'transit' }) {
  const selected = useAppStore((s) => s.selectedCommunityId)
  const busStops = useAppStore((s) => s.busStops)
  const setAnswer = useUiStore((u) => u.setAnswer)
  const answer = useUiStore((u) => u.answer)
  const [ok, setOk] = useState(placesReady())
  useEffect(() => { loadPlaces().then(() => setOk(true)).catch(console.error) }, [])
  if (!ok) return <p className="px-5 py-3 text-sm text-ink-muted">設施資料載入中…</p>
  const f = focus()
  const rows = (kind === 'life' ? LIFE_ROWS : TRANSIT_ROWS).map((r) => ({ r, p: nearest(f.lngLat, r.cats, 1, { maxKm: 3 })[0] }))
  void selected; void busStops
  const go = (title: string, kicker: string, to: [number, number], d: number, detail?: string) =>
    setAnswer({ kicker, title, sub: walkLong(d), detail, source: `設施位置 © OpenStreetMap；${WALK_NOTE}`, from: f.lngLat, to, label: `${title}・走 ${walk(d).minutes} 分` })
  return (
    <div className="panel px-5 py-3" data-testid={`nearest-${kind}`}>
      <div className="mb-1 flex items-baseline justify-between">
        <h3 className="text-sm font-bold text-ink">從{f.name}走過去</h3>
        <span className="text-[10px] text-ink-faint">點一下畫出路線</span>
      </div>
      <ul className="divide-y divide-slate-100">
        {kind === 'transit' && (() => {
          const a = answerBus()
          return a.to ? (
            <li><button className="flex w-full items-center justify-between py-2 text-left" onClick={() => setAnswer(a)}>
              <span><span className="block text-[11px] text-ink-muted">公車站</span><span className="text-sm font-medium text-ink">{a.title.replace(/^最近的公車站是/, '')}</span></span>
              <span className="flex items-center gap-1 text-sm font-bold text-gold"><IconWalk />{a.sub?.match(/\d+ 分鐘/)?.[0]}</span>
            </button></li>
          ) : null
        })()}
        {rows.map(({ r, p }) => (
          <li key={r.label}>
            {p ? (
              <button className={`flex w-full items-center justify-between py-2 text-left ${answer?.to?.[0] === p.lngLat[0] ? 'bg-gold-soft/60' : ''}`} onClick={() => go(p.name, `最近的${r.label}`, p.lngLat, p.distanceKm, PLACE_CAT[p.cat].label)}>
                <span className="min-w-0"><span className="block text-[11px] text-ink-muted">{r.label}</span><span className="block truncate text-sm font-medium text-ink">{p.name}</span></span>
                <span className="ml-2 flex shrink-0 items-center gap-1 text-sm font-bold text-gold"><IconWalk />{walk(p.distanceKm).minutes} 分<span className="ml-1 text-[11px] font-normal text-ink-faint">{walk(p.distanceKm).meters} m</span></span>
              </button>
            ) : (
              <div className="flex justify-between py-2 text-sm text-ink-faint"><span>{r.label}</span><span>3 公里內無資料</span></div>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-1 text-[10px] leading-snug text-ink-faint">{WALK_NOTE}設施位置 © OpenStreetMap。</p>
    </div>
  )
}

function TransitExtras() {
  const s = useAppStore()
  const setAnswer = useUiStore((u) => u.setAnswer)
  return (
    <div className="panel space-y-3 px-5 py-3">
      <button className="w-full rounded-2xl bg-paper px-4 py-3 text-left hover:bg-gold-soft" onClick={() => setAnswer(answerTransit())}>
        <span className="block text-[11px] text-gold">問交通</span>
        <span className="serif text-[15px] font-bold text-ink">最近的車站怎麼走？</span>
      </button>
      <label className="flex cursor-pointer items-center justify-between text-sm">
        <span className="flex items-center gap-2"><input type="checkbox" className="accent-brand" data-testid="show-bus" checked={s.showBus} onChange={(e) => s.setShowBus(e.target.checked)} />公車站牌與路線</span>
      </label>
      <div className="flex items-center justify-between text-sm">
        <label className="flex cursor-pointer items-center gap-2">
          <input type="checkbox" className="accent-brand" data-testid="bus-sim" checked={s.busSim} onChange={(e) => s.setBusSim(e.target.checked)} />
          動態公車（模擬）
        </label>
        <div className="flex overflow-hidden rounded-full border border-slate-200 text-[11px]">
          {[1, 10, 30].map((v) => (
            <button key={v} data-testid={`bus-speed-${v}`} className={`px-2 py-0.5 ${s.busSpeed === v ? 'bg-brand text-white' : 'hover:bg-brand-soft'}`} onClick={() => s.setBusSpeed(v)}>{v}×</button>
          ))}
        </div>
      </div>
      <p className="text-[10px] leading-snug text-ink-faint">公車站牌位置 © OpenStreetMap；經過路線為桃園市公車動態資訊系統 2017 年資料。動態公車依站序與路網模擬行駛，非即時位置。</p>
    </div>
  )
}

function TimeOfDayCard() {
  const hour = useUiStore((u) => u.hour)
  const setHour = useUiStore((u) => u.setHour)
  const live = useUiStore((u) => u.live)
  const setLive = useUiStore((u) => u.setLive)
  const setSimOpen = useUiStore((u) => u.setSimOpen)
  const { elevation, azimuth } = sunAt(hour)
  return (
    <div className="panel px-5 py-3" data-testid="tod-card">
      <div className="flex items-baseline justify-between">
        <h3 className="text-sm font-bold text-ink">一天的光線</h3>
        <span className="text-[11px] text-ink-muted">{live ? '跟著現在時間' : '手動調整'}</span>
      </div>
      <div className="mt-1 flex items-baseline gap-2">
        <span className="serif text-[28px] font-bold tabular-nums text-ink">{fmtHour(hour)}</span>
        <span className="text-xs text-ink-muted">方位 {Math.round(azimuth)}°・高度角 {Math.round(elevation)}°</span>
      </div>
      <input type="range" min={5} max={20} step={0.25} value={Math.min(20, Math.max(5, hour))} onChange={(e) => setHour(+e.target.value)} className="w-full accent-gold" />
      <div className="flex justify-between text-[10px] text-ink-faint"><span>05:00</span><span>中午</span><span>20:00</span></div>
      <div className="mt-2 flex gap-2 text-xs">
        <button className="flex-1 rounded-full border border-slate-200 py-1.5 hover:bg-brand-soft" onClick={() => setLive(true)}>回到現在</button>
        <button className="flex-1 rounded-full bg-brand py-1.5 text-white" onClick={() => setSimOpen(true)}>模擬一天</button>
      </div>
    </div>
  )
}

/** 底部回答卡：點設施標籤、清單或建議問題後顯示（參考影片的大標＋步行時間） */
function AnswerCard() {
  const a = useUiStore((u) => u.answer)
  const setAnswer = useUiStore((u) => u.setAnswer)
  const tab = useUiStore((u) => u.tab)
  const sim = useUiStore((u) => u.simOpen)
  const flyTo = useAppStore((s) => s.flyTo)
  useEffect(() => {
    if (!a?.from || !a.to) return
    const pad = 0.0006
    flyTo({ bounds: [[Math.min(a.from[0], a.to[0]) - pad, Math.min(a.from[1], a.to[1]) - pad], [Math.max(a.from[0], a.to[0]) + pad, Math.max(a.from[1], a.to[1]) + pad]] })
  }, [a, flyTo])
  useEffect(() => {
    document.body.classList.toggle('answering', !!a)
    return () => document.body.classList.remove('answering')
  }, [a])
  if (!a || sim) return null
  const hideOnMobile = !!tab
  return (
    <div className={`pointer-events-auto absolute inset-x-3 bottom-[72px] z-30 rounded-3xl border border-white/80 bg-white/95 p-4 shadow-float backdrop-blur md:bottom-[100px] md:left-auto md:right-6 md:w-[420px] ${hideOnMobile ? 'hidden md:block' : ''}`} data-testid="answer-card">
      <div className="flex items-start justify-between gap-2">
        <div className="text-[11px] font-medium tracking-[0.16em] text-gold">{a.kicker}</div>
        <button className="-mr-1 -mt-1 grid h-8 w-8 place-items-center rounded-full text-ink-muted hover:bg-brand-soft" onClick={() => setAnswer(null)} aria-label="關閉"><IconClose /></button>
      </div>
      <div className="serif -mt-1 text-[22px] font-bold leading-snug text-ink">{a.title}</div>
      {a.sub && <div className="mt-0.5 text-[15px] text-ink">{a.sub}</div>}
      {a.detail && <div className="mt-1 text-[13px] leading-relaxed text-ink-muted">{a.detail}</div>}
      {a.source && <div className="mt-2 text-[10px] leading-snug text-ink-faint">{a.source}</div>}
      <div className="no-scrollbar -mx-1 mt-3 flex gap-2 overflow-x-auto px-1">
        {CHIPS.slice(0, 5).map((c) => (
          <button key={c.q} className="shrink-0 rounded-full border border-slate-200 bg-white px-3 py-1 text-[12px] text-ink hover:border-gold" onClick={() => setAnswer(c.run())}>{c.q}</button>
        ))}
      </div>
    </div>
  )
}

export type { ReactNode }
