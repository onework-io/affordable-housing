// 「算距離」與 AI 顧問的在地回答：以真實設施點（OSM）、POI 資料庫、公車站牌與房源資料計算
import type { BusStop, LngLat, Unit } from '@/types'
import { useAppStore, selectedCommunity } from '@/store/useAppStore'
import { PLACE_CAT, nearest, countWithin, placesReady, type PlaceHit } from '@/services/places'
import { searchPoi } from '@/services/poi'
import { haversine } from '@/utils/geo'
import { walk, walkLong, WALK_NOTE } from '@/utils/walk'

export interface Answer {
  kicker: string
  title: string
  sub?: string
  detail?: string
  source?: string
  from?: LngLat
  to?: LngLat
  label?: string
  /** 回答後建議切到的分頁 */
  tab?: 'sun' | 'units' | 'building'
}

const OSM = '設施位置 © OpenStreetMap'
export const focus = (): { lngLat: LngLat; name: string } => {
  const s = useAppStore.getState()
  const c = selectedCommunity(s) ?? s.communities.find((x) => x.id === 'A11') ?? s.communities[0]
  return c ? { lngLat: c.lngLat, name: c.name } : { lngLat: [121.301, 24.993], name: '示範社區' }
}

export function nearestBus(from: LngLat): (BusStop & { distanceKm: number }) | null {
  let best: (BusStop & { distanceKm: number }) | null = null
  for (const b of useAppStore.getState().busStops) {
    const d = haversine(from, b.lngLat)
    if (!best || d < best.distanceKm) best = { ...b, distanceKm: d }
  }
  return best
}

const placeAnswer = (kicker: string, p: PlaceHit | undefined, extra?: string, src = OSM): Answer | null => {
  if (!p) return null
  const f = focus()
  return { kicker, title: `最近的是${p.name}`, sub: walkLong(p.distanceKm), detail: extra, source: `${src}；${WALK_NOTE}`, from: f.lngLat, to: p.lngLat, label: `${p.name}・走 ${walk(p.distanceKm).minutes} 分` }
}

const none = (what: string): Answer => ({ kicker: '找不到', title: `附近 2 公里內沒有${what}資料`, sub: '展示版資料只涵蓋桃園區、中壢一帶。', source: OSM })

export function answerTransit(): Answer {
  const f = focus()
  const rail = nearest(f.lngLat, ['rail'], 1, { maxKm: 3 })[0]
  const bus = nearestBus(f.lngLat)
  const busTxt = bus ? `公車站「${bus.name}」${walkLong(bus.distanceKm)}，經過 ${bus.routes.length} 條路線。` : ''
  if (rail) return placeAnswer('問交通・馬上走出路線給你看', rail, busTxt, `${OSM}；公車站牌 © OpenStreetMap、路線為 2017 年資料`)!
  if (bus) return { kicker: '問交通', title: `最近的公車站是「${bus.name}」`, sub: walkLong(bus.distanceKm), detail: `經過 ${bus.routes.length} 條路線。`, source: WALK_NOTE, from: f.lngLat, to: bus.lngLat, label: `${bus.name}・走 ${walk(bus.distanceKm).minutes} 分` }
  return none('車站')
}
export function answerBus(): Answer {
  const f = focus()
  const bus = nearestBus(f.lngLat)
  if (!bus) return none('公車站')
  const codes = bus.routes.slice(0, 6).map((r) => r.code).join('、')
  return { kicker: '問公車', title: `最近的公車站是「${bus.name}」`, sub: walkLong(bus.distanceKm), detail: bus.routes.length ? `經過 ${bus.routes.length} 條路線：${codes}${bus.routes.length > 6 ? ' 等' : ''}。` : '這站的路線資料未對應。', source: `站牌位置 © OpenStreetMap；路線為桃園市公車動態資訊系統 2017 年資料；${WALK_NOTE}`, from: f.lngLat, to: bus.lngLat, label: `${bus.name}・走 ${walk(bus.distanceKm).minutes} 分` }
}
export function answerGrocery(): Answer {
  const f = focus()
  const mk = nearest(f.lngLat, ['market'], 1, { maxKm: 2.5 })[0]
  const sm = nearest(f.lngLat, ['grocery'], 1, { maxKm: 2.5 })[0]
  const first = mk && (!sm || mk.distanceKm < sm.distanceKm * 1.6) ? mk : sm
  const other = first === mk ? sm : mk
  return placeAnswer('買菜去哪裡', first, other ? `另有${PLACE_CAT[other.cat].label}「${other.name}」，${walkLong(other.distanceKm)}。` : undefined) ?? none('市場或超市')
}
export function answerNightMedical(): Answer {
  const f = focus()
  const h = nearest(f.lngLat, ['hospital'], 1, { maxKm: 5 })[0]
  const c = nearest(f.lngLat, ['clinic'], 1, { maxKm: 2 })[0]
  const ph = nearest(f.lngLat, ['pharmacy'], 1, { maxKm: 2 })[0]
  const a = placeAnswer('半夜發燒・告訴你最近的急診', h, [c && `平常看小病：「${c.name}」${walkLong(c.distanceKm)}。`, ph && `藥局：「${ph.name}」${walkLong(ph.distanceKm)}。`, '是否有 24 小時急診請先致電確認；很急就打 119。'].filter(Boolean).join(''))
  return a ?? none('醫院')
}
export function answerSchool(): Answer {
  const f = focus()
  const sc = nearest(f.lngLat, ['school'], 1, { maxKm: 3 })[0]
  const kd = nearest(f.lngLat, ['kinder'], 1, { maxKm: 2 })[0]
  return placeAnswer('小孩上學多遠', sc, kd ? `幼兒園「${kd.name}」${walkLong(kd.distanceKm)}。學區以教育局公告為準。` : '學區以教育局公告為準。') ?? none('學校')
}
export function answerPark(): Answer {
  const f = focus()
  const p = nearest(f.lngLat, ['park'], 1, { maxKm: 2 })[0]
  return placeAnswer('散步去哪', p, `步行 10 分鐘內共有 ${countWithin(f.lngLat, ['park'], 0.6)} 處公園綠地。`) ?? none('公園')
}
export function answerConv(): Answer {
  const f = focus()
  const p = nearest(f.lngLat, ['conv'], 1, { maxKm: 1.5 })[0]
  return placeAnswer('半夜嘴饞', p, `步行 5 分鐘內共有 ${countWithin(f.lngLat, ['conv'], 0.3)} 家便利商店。`) ?? none('便利商店')
}
export function answerFood(kw?: string): Answer {
  const f = focus()
  const hits = searchPoi(f.lngLat, 1.5, kw ?? '', 'restaurant').slice(0, 3)
  if (hits.length) {
    const [h, ...rest] = hits
    return { kicker: kw ? `想吃${kw}` : '附近吃什麼', title: `最近的是${h.name}`, sub: walkLong(h.distanceKm), detail: [h.cuisine && `料理：${h.cuisine}。`, rest.length ? `再遠一點：${rest.map((r) => `${r.name}（走 ${walk(r.distanceKm).minutes} 分）`).join('、')}。` : ''].filter(Boolean).join(''), source: `生活圈 POI 資料庫（OSM、桃園市觀光旅遊局）；${WALK_NOTE}`, from: f.lngLat, to: h.lngLat, label: `${h.name}・走 ${walk(h.distanceKm).minutes} 分` }
  }
  const p = nearest(f.lngLat, ['food'], 1, { maxKm: 1.5, kw: kw ? new RegExp(kw) : undefined })[0]
  return placeAnswer(kw ? `想吃${kw}` : '附近吃什麼', p) ?? none('餐廳')
}
export function answerBreakfast(): Answer {
  const f = focus()
  const p = nearest(f.lngLat, ['food'], 1, { maxKm: 1.5, kw: /早餐|早午餐|豆漿|美而美|麥味登|弘爺|拉亞|晨間|蛋餅/ })[0] ?? nearest(f.lngLat, ['conv'], 1, { maxKm: 1 })[0]
  return placeAnswer('早餐吃什麼', p) ?? none('早餐店')
}

function unitsOf(): Unit[] {
  const s = useAppStore.getState()
  const c = selectedCommunity(s) ?? s.communities.find((x) => x.id === focus().name) ?? null
  const id = c?.id ?? 'A11'
  return s.allUnits[id] ?? s.units
}
export function answerPrice(): Answer {
  const f = focus()
  const us = unitsOf().filter((u) => u.status === 'on-sale' && u.price)
  if (!us.length) return { kicker: '一坪多少', title: '價格尚待公告', sub: '目前沒有已公告總價的銷售中戶別。', source: '示範資料' }
  const per = us.map((u) => u.price! / u.area)
  const avg = per.reduce((a, b) => a + b, 0) / per.length
  const min = Math.min(...us.map((u) => u.price!))
  const max = Math.max(...us.map((u) => u.price!))
  return { kicker: '一坪多少', title: `平均每坪約 ${avg.toFixed(1)} 萬`, sub: `${f.name} 銷售中 ${us.length} 戶已公告總價，${min.toLocaleString()}–${max.toLocaleString()} 萬。`, detail: '含公設坪數計算、不含車位。', source: '社區資料查詢日 115.10.07（示範資料）', tab: 'units' }
}
export function answerStock(): Answer {
  const s = useAppStore.getState()
  const f = focus()
  const c = selectedCommunity(s) ?? s.communities.find((x) => x.name === f.name)
  const n = c ? s.onSaleCounts[c.id] ?? 0 : 0
  const us = unitsOf().filter((u) => u.status === 'on-sale')
  const rooms = new Map<string, number>()
  for (const u of us) rooms.set(u.layout.slice(0, 2), (rooms.get(u.layout.slice(0, 2)) ?? 0) + 1)
  return { kicker: '還有幾戶可以買', title: `${f.name} 銷售中 ${n} 戶`, sub: [...rooms].map(([k, v]) => `${k} ${v} 戶`).join('・') || undefined, detail: '點「房源」分頁看每一戶的格局、坪數與總價。', source: '示範資料', tab: 'units' }
}

export const CHIPS: { q: string; run: () => Answer }[] = [
  { q: '最近的捷運／火車站？', run: answerTransit },
  { q: '買菜去哪裡？', run: answerGrocery },
  { q: '半夜發燒去哪？', run: answerNightMedical },
  { q: '小孩上學多遠？', run: answerSchool },
  { q: '附近吃什麼？', run: () => answerFood() },
  { q: '一坪多少？', run: answerPrice },
  { q: '還有幾戶可以買？', run: answerStock },
  { q: '公車可以到哪？', run: answerBus },
]

/** 關鍵字對應（沒有 Claude 時的在地回答） */
export function routeQuestion(q: string): Answer | null {
  const t = q.replace(/\s/g, '')
  if (!placesReady()) return null
  if (/公車|巴士/.test(t)) return answerBus()
  if (/捷運|火車|車站|高鐵|通勤|上班|交通/.test(t)) return answerTransit()
  if (/發燒|急診|醫院|看病|生病|診所|受傷/.test(t)) return answerNightMedical()
  if (/藥局|買藥/.test(t)) { const f = focus(); return placeAnswer('買藥', nearest(f.lngLat, ['pharmacy'], 1, { maxKm: 2 })[0]) ?? none('藥局') }
  if (/買菜|菜市場|市場|超市|生鮮|量販/.test(t)) return answerGrocery()
  if (/超商|便利|7-?11|全家|萊爾富|宵夜/.test(t)) return answerConv()
  if (/上學|學校|小孩|孩子|國小|國中|幼兒園|托嬰/.test(t)) return answerSchool()
  if (/公園|散步|運動|遛狗|綠地/.test(t)) return answerPark()
  if (/早餐/.test(t)) return answerBreakfast()
  const food = t.match(/(拉麵|火鍋|咖啡|牛排|壽司|燒肉|義大利麵|披薩|小吃|麵|飯)/)
  if (food) return answerFood(food[1])
  if (/吃|餐廳|午餐|晚餐|美食/.test(t)) return answerFood()
  if (/坪|價格|多少錢|總價|單價|房價|貴/.test(t)) return answerPrice()
  if (/幾戶|還有|可以買|銷售|剩/.test(t)) return answerStock()
  if (/日照|陽光|西曬|曬|採光/.test(t)) return { kicker: '日照', title: '打開日照分析，看每一層曬多久', sub: '選日期與時段，3D 建物會直接著色。', tab: 'sun' }
  if (/預約|看屋|聯絡|顧問|業務/.test(t)) return { kicker: '專屬顧問', title: '這是示範版，不會送出預約', sub: '正式版會把需求轉給可負擔住宅交易平台的專人。', detail: '現在可以先看房源、720 環景或模擬一天。' }
  return null
}
