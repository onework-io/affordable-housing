// 步行估算：直線距離 × 1.25（街道繞行係數），步速 75 公尺／分（約 4.5 km/h）。
// 未經路網計算，只用於「走幾分鐘」的參考；畫面上會註明。
export const DETOUR = 1.25
export const WALK_M_PER_MIN = 75

export function walk(distKm: number) {
  const meters = Math.round((distKm * 1000 * DETOUR) / 10) * 10
  const minutes = Math.max(1, Math.round(meters / WALK_M_PER_MIN))
  return { meters, minutes }
}
export const walkShort = (distKm: number) => `走 ${walk(distKm).minutes} 分`
export const walkLong = (distKm: number) => {
  const w = walk(distKm)
  return `走路 ${w.minutes} 分鐘（約 ${w.meters.toLocaleString()} 公尺）`
}
export const WALK_NOTE = '步行時間以直線距離 × 1.25 估算街道繞行、步速每分鐘 75 公尺，未經路網計算。'
