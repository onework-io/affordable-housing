export type LngLat = [number, number]

export type TravelMode = 'walk' | 'drive'
export type FacilityCategory = 'medical' | 'shopping' | 'school' | 'park' | 'transit' | 'public'
export type UnitStatus = 'on-sale' | 'reserved' | 'sold'
export type ViewMode = '2d' | '3d'

/** BIM/GLB 模型對應（後台「住宅與建物管理」維護的欄位） */
export interface ModelPlacement {
  manifestUrl: string
  baseUrl: string
  anchor: LngLat // 模型局部原點對應的經緯度
  yaw: number // 旋轉角（度，順時針）
  altitude: number // 底部高程（公尺）
  status: 'confirmed' | 'pending'
  source: string
  /** 'upload'：後台上傳的單一 GLB（存於瀏覽器 IndexedDB）；未填為 manifest 分層模型 */
  kind?: 'manifest' | 'upload'
  /** 上傳 GLB 的儲存鍵 */
  uploadKey?: string
  /** 單一 GLB 的靜態網址（隨網站部署，例：models/pinju.glb）；有此值時不讀 IndexedDB */
  url?: string
  /** 單位換算（模型單位 → 公尺）：m=1、cm=0.01、mm=0.001、ft=0.3048 */
  scale?: number
  /** 模型上軸：glTF 標準為 Y；部分 BIM 匯出為 Z */
  upAxis?: 'Y' | 'Z'
  /** 原點置中：模型局部座標中，要對到錨點的點（底面中心） */
  center?: [number, number, number]
  /** 是否將底面中心對齊錨點（否則以模型原點對齊） */
  recenter?: boolean
  /** 模型局部座標包圍盒 [minX, minY, minZ, maxX, maxY, maxZ]（模型單位） */
  bounds?: [number, number, number, number, number, number]
  /** 模型尺寸（公尺，寬 × 深 × 高） */
  size?: [number, number, number]
  /** 每層樓高（公尺），供樓層亮顯與視野分析推算 */
  floorHeight?: number
  /** 各樓層樓板高度（模型局部上軸座標，索引 0＝1F）；有此值時優先於 floorHeight */
  floorLevels?: number[]
  /** 屋頂層樓板高度（模型局部上軸座標），以上歸為 RF */
  roofLevel?: number
  /** 雙塔模型依平面座標切分棟別：座標 < at 歸 low 棟，否則歸 high 棟 */
  towerSplit?: { axis: 'x' | 'z'; at: number; low: string; high: string }
  /** 分層模型的平面輪廓（錨點為原點、東北向公尺、未旋轉），供日照分析；tower 對應棟別，其他（例 PODIUM）為裙樓 */
  outlines?: { tower: string; ring: [number, number][]; top: number }[]
  fileName?: string
  bytes?: number
  tris?: number
  uploadedAt?: string
}

/** 無 BIM 模型時的示意量體 */
export interface Massing {
  footprint: LngLat[]
  floorHeight: number
}

export interface Tower {
  id: string // 與模型 manifest 的 tower 對應，例如 T1
  label: string // 例如 A 棟
  fromFloor: number
  toFloor: number
  unitCodes: string[] // 每層戶別代號
}

export interface Community {
  id: string
  name: string
  district: string
  address: string
  lngLat: LngLat
  floorsAbove: number
  floorsBelow: number
  siteArea: number // 平方公尺
  towers: Tower[]
  model?: ModelPlacement
  massing?: Massing
  dataDate: string
  note?: string
  demoOnSale?: number // 示範：後台新增社區時指定的銷售中戶數
}

export interface Unit {
  id: string
  communityId: string
  tower: string
  level: number
  code: string
  label: string // 例如 A 棟 12F-A1
  layout: string
  area: number // 坪（含公設）
  indoorArea: number // 坪
  price: number | null // 萬元；null = 待公告
  status: UnitStatus
  panoUrl: string | null // null = 尚未提供環景
}

export interface Facility {
  id: string
  category: FacilityCategory
  name: string
  lngLat: LngLat
}

export interface LifeCircleQuery {
  center: LngLat
  centerLabel: string
  mode: TravelMode
  minutes: number
  radiusKm: number
}

export interface LifeCircleResult {
  facilities: (Facility & { distanceKm: number })[]
  communities: { id: string; distanceKm: number }[]
}

/** 模型 manifest（scripts/prepare-model.mjs 產生） */
export interface ModelManifest {
  source: string
  meshes: { id: string; file: string; bytes: number; tris: number; usedBy: number }[]
  floors: { id: string; tower: string; floor: string; level: number; mesh: string; offsetY: number; minY: number; maxY: number }[]
  totalBytes: number
}

/** 公車站牌（位置：OpenStreetMap；經過路線：桃園市公車動態資訊系統 2017 資料） */
export interface BusRoute { code: string; from: string; to: string }
export interface BusStop { id: string; name: string; lngLat: LngLat; routes: BusRoute[] }

/** 生活圈 POI（public/data/poi.json） */
export type PoiCategory = 'restaurant' | 'attraction' | 'museum' | 'hotel' | 'consume'
export interface PoiItem {
  id: string; name: string; cat: PoiCategory; lngLat: LngLat
  district: string; addr: string; tel: string; cuisine: string; hours: string
  web: string; price: string; en: string; src: string; srcUrl: string; desc: string
}
export interface PoiHit extends PoiItem { distanceKm: number }
