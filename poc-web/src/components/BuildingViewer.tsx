// 單棟檢視（three.js）：點選地圖上的 BIM 模型後切換到單一建物，
// 可環繞檢視、依棟別篩選、剖切樓層、分層展開，點樓層即在右側列出該層戶別。
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { getModelUrl } from '@/utils/modelStore'
import { useUiStore, fmtHour } from '@/store/useUiStore'
import { sunAt } from '@/front/scene'
import { selectedCommunity, selectedUnit, useAppStore } from '@/store/useAppStore'
import * as api from '@/services/api'
import { resolveAsset } from '@/utils/assetUrl'
import type { ModelManifest, ModelPlacement } from '@/types'

const C_BASE = new THREE.Color('#f4f5f2')
const C_PODIUM = new THREE.Color('#e5e7e3')
const C_SEL = new THREE.Color('#c49840')
const C_HOVER = new THREE.Color('#e6d3a3')
const C_SALE = new THREE.Color('#f3ead6')
const EXPLODE_GAP = 2.4 // 分層展開時每層間距（公尺）

interface FloorObj {
  id: string
  tower: string
  level: number
  floor: string
  offsetY: number
  group: THREE.Group
  mat: THREE.MeshStandardMaterial
  lines: THREE.LineSegments[]
  /** 各網格與其原始材質（每層一份，才能個別半透明／亮顯） */
  meshes: { mesh: THREE.Mesh; orig: THREE.Material }[]
  /** 夜間窗戶燈光（shader uniforms） */
  win?: WinUniforms
}

interface WinUniforms { uY0: { value: number }; uY1: { value: number }; uLift: { value: number }; uSeed: { value: number }; uDim: { value: number } }

/** 全場共用：夜間程度 0（白天）～1（夜晚） */
const NIGHT = { value: 0 }
const C_NIGHT = new THREE.Color('#2a3346')

/**
 * 夜間窗戶：白模沒有玻璃材質，以 shader 依立面座標畫出窗格，隨機亮燈。
 * uY0／uY1 為該層樓板高度範圍，窗戶只出現在樓層中段。
 */
function addWindows(mat: THREE.MeshStandardMaterial, w: WinUniforms) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = NIGHT
    Object.assign(sh.uniforms, w)
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNorm;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWNorm = normalize(mat3(modelMatrix) * objectNormal);')
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vWPos; varying vec3 vWNorm;
uniform float uNight; uniform float uDim; uniform float uY0; uniform float uY1; uniform float uLift; uniform float uSeed;
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
if (uNight > 0.01) {
  float facade = smoothstep(0.6, 0.9, 1.0 - abs(vWNorm.y));
  float along = abs(vWNorm.x) > abs(vWNorm.z) ? vWPos.z : vWPos.x;
  float fy = (vWPos.y - uLift - uY0) / max(0.5, uY1 - uY0);
  float cx = floor(along / 2.3);
  float fx = fract(along / 2.3);
  float win = step(0.12, fx) * step(fx, 0.88) * step(0.22, fy) * step(fy, 0.86);
  float r = h21(vec2(cx, uSeed));
  float lit = step(0.5, r);
  vec3 warm = mix(vec3(1.0, 0.72, 0.38), vec3(1.0, 0.88, 0.62), h21(vec2(cx * 1.7, uSeed + 3.1)));
  totalEmissiveRadiance += uNight * uDim * facade * win * lit * warm * (0.55 + 0.6 * r);
}`,
      )
  }
  mat.customProgramCacheKey = () => 'bv-windows'
}

/** 依時段算光線：太陽方位、夜間程度、黃昏程度 */
function lightAt(hour: number) {
  const { azimuth, elevation } = sunAt(hour)
  const night = THREE.MathUtils.clamp((3 - elevation) / 10, 0, 1)
  const dusk = elevation > -6 && elevation < 16 ? Math.max(0, 1 - Math.abs(elevation - 4) / 12) : 0
  return { az: (azimuth * Math.PI) / 180, el: (Math.max(elevation, 3) * Math.PI) / 180, elevation, night, dusk }
}

type MatMode = 'white' | 'original'

/** 每層一份原始材質的複本 */
function origCache() {
  const m = new Map<string, THREE.Material>()
  return (src: THREE.Material) => {
    if (!m.has(src.uuid)) {
      const c = src.clone()
      c.userData.baseOpacity = c.opacity
      c.userData.baseTransparent = c.transparent
      m.set(src.uuid, c)
    }
    return m.get(src.uuid)!
  }
}

/**
 * 單一 GLB（後台上傳或隨站部署）：依樓板高度與棟別切分三角面，組成「每棟每層」一組網格，
 * 幾何共用原始頂點資料、只重建索引，記憶體負擔小。
 */
async function buildSingleGlb(url: string, m: ModelPlacement, towerIds: string[], root: THREE.Group, onProgress: (p: number) => void): Promise<FloorObj[]> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  const gltf = await loader.loadAsync(url, (e) => e.total && onProgress(0.8 * (e.loaded / e.total)))
  const scene = gltf.scene
  // 上軸 Z 的模型先轉成 Y 朝上
  if ((m.upAxis ?? 'Y') === 'Z') scene.rotation.x = -Math.PI / 2
  scene.updateMatrixWorld(true)
  const levels = m.floorLevels ?? []
  const fh = m.floorHeight ?? 3.2
  const bb = new THREE.Box3().setFromObject(scene)
  const minY = bb.min.y
  const roof = m.roofLevel
  const tol = 0.3
  const levelOf = (y: number) => {
    if (roof != null && y >= roof - tol) return 99
    if (levels.length) {
      let i = levels.length - 1
      while (i > 0 && y < levels[i] - tol) i--
      return i + 1
    }
    return Math.max(1, Math.floor((y - minY + tol) / fh) + 1)
  }
  const sp = m.towerSplit
  const towerOf = (x: number, z: number) => (sp ? ((sp.axis === 'x' ? x : z) < sp.at ? sp.low : sp.high) : towerIds[0] ?? 'M')

  type Bucket = { tower: string; level: number; parts: Map<THREE.Mesh, number[]> }
  const buckets = new Map<string, Bucket>()
  const meshes: THREE.Mesh[] = []
  scene.traverse((o) => (o as THREE.Mesh).isMesh && meshes.push(o as THREE.Mesh))
  const v = new THREE.Vector3()
  const pts = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
  let doneTris = 0
  const totalTris = meshes.reduce((a, me) => a + (me.geometry.index ? me.geometry.index.count : me.geometry.attributes.position.count) / 3, 0)
  for (const me of meshes) {
    const g = me.geometry
    const pos = g.attributes.position
    const idx = g.index
    const n = idx ? idx.count : pos.count
    for (let i = 0; i < n; i += 3) {
      for (let k = 0; k < 3; k++) pts[k].fromBufferAttribute(pos, idx ? idx.getX(i + k) : i + k).applyMatrix4(me.matrixWorld)
      v.copy(pts[0]).add(pts[1]).add(pts[2]).multiplyScalar(1 / 3)
      const tw = towerOf(v.x, v.z)
      const lv = levelOf(v.y)
      const key = `${tw}|${lv}`
      let b = buckets.get(key)
      if (!b) buckets.set(key, (b = { tower: tw, level: lv, parts: new Map() }))
      let arr = b.parts.get(me)
      if (!arr) b.parts.set(me, (arr = []))
      arr.push(idx ? idx.getX(i) : i, idx ? idx.getX(i + 1) : i + 1, idx ? idx.getX(i + 2) : i + 2)
    }
    doneTris += n / 3
    onProgress(0.8 + 0.2 * (doneTris / totalTris))
    await new Promise((r) => setTimeout(r, 0))
  }
  const lineMat = new THREE.LineBasicMaterial({ color: '#64748b', transparent: true, opacity: 0.55 })
  const withEdges = totalTris < 400_000 // 大模型不畫邊線，避免卡頓
  const floors: FloorObj[] = []
  for (const b of [...buckets.values()].sort((a, c) => a.level - c.level)) {
    const group = new THREE.Group()
    const mat = new THREE.MeshStandardMaterial({ color: C_BASE.clone(), roughness: 0.85, metalness: 0, transparent: true, opacity: 1 })
    const orig = origCache()
    const id = `${b.tower}-${b.level}`
    const items: FloorObj['meshes'] = []
    const lines: THREE.LineSegments[] = []
    for (const [src, arr] of b.parts) {
      const g = new THREE.BufferGeometry()
      for (const [name, attr] of Object.entries(src.geometry.attributes)) g.setAttribute(name, attr)
      g.setIndex(new THREE.BufferAttribute(new Uint32Array(arr), 1))
      const om = orig(Array.isArray(src.material) ? src.material[0] : src.material)
      const mesh = new THREE.Mesh(g, mat)
      mesh.matrixAutoUpdate = false
      mesh.matrix.copy(src.matrixWorld)
      mesh.userData.floorId = id
      if (withEdges) {
        const ls = new THREE.LineSegments(new THREE.EdgesGeometry(g, 30), lineMat)
        ls.raycast = () => {}
        mesh.add(ls)
        lines.push(ls)
      }
      group.add(mesh)
      items.push({ mesh, orig: om })
    }
    root.add(group)
    floors.push({ id, tower: b.tower, level: b.level, floor: b.level === 99 ? 'RF' : `${b.level}F`, offsetY: 0, group, mat, lines, meshes: items })
  }
  return floors
}

function attachWindows(floors: FloorObj[]) {
  for (const f of floors) {
    if (f.tower === 'PODIUM') continue
    const b = new THREE.Box3().setFromObject(f.group)
    if (b.isEmpty()) continue
    const w: WinUniforms = { uY0: { value: b.min.y }, uY1: { value: b.max.y }, uLift: { value: 0 }, uSeed: { value: f.level * 7.13 + (f.tower.charCodeAt(f.tower.length - 1) % 13) }, uDim: { value: 1 } }
    f.win = w
    addWindows(f.mat, w)
  }
}

export default function BuildingViewer() {
  const s = useAppStore()
  const tabOpen = useUiStore((u) => !!u.tab)
  const c = selectedCommunity(s)
  const unit = selectedUnit(s)
  const hostRef = useRef<HTMLDivElement>(null)
  const floorsRef = useRef<FloorObj[]>([])
  const ctxRef = useRef<{
    renderer: THREE.WebGLRenderer; camera: THREE.PerspectiveCamera; controls: OrbitControls; root: THREE.Group; fit: () => void
    scene: THREE.Scene; sun: THREE.DirectionalLight; hemi: THREE.HemisphereLight; fill: THREE.DirectionalLight; ground: THREE.MeshBasicMaterial; grid: THREE.GridHelper
    fly: (pos: THREE.Vector3, target: THREE.Vector3, ms?: number) => void
  } | null>(null)
  const [progress, setProgress] = useState(0)
  const [ready, setReady] = useState(false)
  const [tower, setTower] = useState<'ALL' | string>('ALL')
  const [cut, setCut] = useState(99)
  const [explode, setExplode] = useState(false)
  const [ghost, setGhost] = useState(true)
  const [matMode, setMatMode] = useState<MatMode>('white')
  const [hover, setHover] = useState<{ id: string; x: number; y: number } | null>(null)
  /** 室內檢視：把選取的樓層整層抽出，顯示隔間、家具與材質 */
  const [interior, setInterior] = useState(false)
  const [intBusy, setIntBusy] = useState(false)
  const manifestRef = useRef<ModelManifest | null>(null)
  const hour = useUiStore((u) => u.hour)
  const light = useMemo(() => lightAt(hour), [hour])
  const nightQ = Math.round(light.night * 20) / 20
  const [playing, setPlaying] = useState(false)
  /** 戶別格子點選的那一戶 */
  const [pick, setPick] = useState<string | null>(null)
  /** 走進戶內：第一人稱，view＝客廳／窗邊／回頭看 */
  const [walk, setWalk] = useState<{ code: string; view: number } | null>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const isNarrow = typeof window !== 'undefined' && window.innerWidth < 768
  const [gridW, setGridW] = useState(240)
  useEffect(() => {
    const el = gridRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setGridW(el.offsetWidth))
    ro.observe(el)
    return () => ro.disconnect()
  })
  const [pendingWalk, setPendingWalk] = useState<string | null>(null)
  const walkRef = useRef(walk)
  walkRef.current = walk
  const interiorMetaRef = useRef<{ group: THREE.Group; units: { code: string; x: number; y: number; z: number }[] } | null>(null)
  const unitsByFloor = useMemo(() => {
    const m = new Map<string, typeof s.units>()
    for (const u of s.units) {
      const k = `${u.tower}|${u.level}`
      if (!m.has(k)) m.set(k, [])
      m.get(k)!.push(u)
    }
    for (const a of m.values()) a.sort((x, y) => x.code.localeCompare(y.code))
    return m
  }, [s.units])
  const labelHostRef = useRef<HTMLDivElement>(null)

  const towers = c?.towers ?? []
  const maxLevel = Math.max(0, ...towers.map((t) => t.toFloor))
  const sel = s.floorFilter ?? (unit ? { tower: unit.tower, level: unit.level } : null)
  const saleByFloor = useMemo(() => {
    const m = new Map<string, number>()
    for (const u of s.units) if (u.status === 'on-sale') m.set(`${u.tower}|${u.level}`, (m.get(`${u.tower}|${u.level}`) ?? 0) + 1)
    return m
  }, [s.units])

  // 建立場景（一次）
  useEffect(() => {
    const host = hostRef.current
    if (!host || !c?.model) return
    let disposed = false
    const renderer = new THREE.WebGLRenderer({ antialias: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setSize(host.clientWidth, host.clientHeight)
    renderer.outputColorSpace = THREE.SRGBColorSpace
    host.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#f1f0ec')
    scene.fog = new THREE.Fog('#eef2f0', 400, 900)
    const camera = new THREE.PerspectiveCamera(40, host.clientWidth / host.clientHeight, 0.5, 3000)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.maxPolarAngle = Math.PI * 0.495
    let userMoved = false
    controls.addEventListener('start', () => (userMoved = true))

    const hemi = new THREE.HemisphereLight('#ffffff', '#b7c4bd', 1.6)
    scene.add(hemi)
    const sun = new THREE.DirectionalLight('#ffffff', 1.6)
    sun.position.set(120, 220, 90)
    scene.add(sun)
    const fill = new THREE.DirectionalLight('#ffffff', 0.5)
    fill.position.set(-150, 80, -120)
    scene.add(fill)

    const grid = new THREE.GridHelper(400, 40, '#9fb3aa', '#d3ddd8')
    ;(grid.material as THREE.Material).transparent = true
    ;(grid.material as THREE.Material).opacity = 0.6
    scene.add(grid)
    const groundMat = new THREE.MeshBasicMaterial({ color: '#e3ebe7' })
    const ground = new THREE.Mesh(new THREE.CircleGeometry(200, 64), groundMat)
    ground.rotation.x = -Math.PI / 2
    ground.position.y = -0.05
    scene.add(ground)

    const root = new THREE.Group()
    scene.add(root)
    const lineMat = new THREE.LineBasicMaterial({ color: '#64748b', transparent: true, opacity: 0.55 })

    const fit = () => {
      const box = new THREE.Box3().setFromObject(root)
      if (box.isEmpty()) return
      const size = box.getSize(new THREE.Vector3())
      const center = box.getCenter(new THREE.Vector3())
      const r = size.length() / 2 // 外接球半徑
      const vHalf = THREE.MathUtils.degToRad(camera.fov / 2)
      const hHalf = Math.atan(Math.tan(vHalf) * camera.aspect)
      const dist = (r / Math.sin(Math.min(vHalf, hHalf))) * 1.2
      const dir = new THREE.Vector3(0.62, 0.32, 0.72).normalize()
      controls.target.copy(center)
      camera.position.copy(center).addScaledVector(dir, dist)
      camera.near = r / 100
      camera.far = dist + r * 10
      camera.updateProjectionMatrix()
      controls.update()
    }
    // 鏡頭飛行：點一戶飛過去、走進室內
    let flyAnim: { p0: THREE.Vector3; t0: THREE.Vector3; p1: THREE.Vector3; t1: THREE.Vector3; start: number; ms: number } | null = null
    const fly = (pos: THREE.Vector3, target: THREE.Vector3, ms = 1100) => {
      userMoved = true
      flyAnim = { p0: camera.position.clone(), t0: controls.target.clone(), p1: pos.clone(), t1: target.clone(), start: performance.now(), ms }
    }
    ctxRef.current = { renderer, camera, controls, root, fit, scene, sun, hemi, fill, ground: groundMat, grid, fly }
    if (new URLSearchParams(location.search).has('demo'))
      (window as unknown as { __bv: unknown }).__bv = {
        info: () => {
          const b = new THREE.Box3().setFromObject(root)
          return { min: b.min.toArray(), max: b.max.toArray(), cam: camera.position.toArray(), aspect: camera.aspect, w: host.clientWidth, h: host.clientHeight }
        },
      }

    // 載入：每個 mesh 檔只載一次，各樓層共用幾何
    ;(async () => {
      const mdl = c.model!
      if (mdl.kind === 'upload') {
        const url = mdl.url ? await resolveAsset(import.meta.env.BASE_URL + mdl.url) : mdl.uploadKey ? await getModelUrl(mdl.uploadKey) : null
        if (!url) throw new Error('找不到模型檔')
        const floors = await buildSingleGlb(url, mdl, (c.towers ?? []).map((t) => t.id), root, (p) => !disposed && setProgress(p))
        if (disposed) return
        const box = new THREE.Box3().setFromObject(root)
        const center = box.getCenter(new THREE.Vector3())
        root.position.set(-center.x, -box.min.y, -center.z)
        root.updateMatrixWorld(true)
        attachWindows(floors)
        floorsRef.current = floors
        fit()
        setReady(true)
        return
      }
      const manifest: ModelManifest = await api.getModelManifest(c.model!.manifestUrl)
      manifestRef.current = manifest
      const loader = new GLTFLoader()
      const geoms = new Map<string, { scene: THREE.Group; edges: Map<THREE.BufferGeometry, THREE.EdgesGeometry> }>()
      let done = 0
      await Promise.all(
        manifest.meshes.map(async (m) => {
          const url = await resolveAsset(c.model!.baseUrl + m.file)
          const gltf = await loader.loadAsync(url)
          const edges = new Map<THREE.BufferGeometry, THREE.EdgesGeometry>()
          gltf.scene.traverse((o) => {
            const mesh = o as THREE.Mesh
            if (mesh.isMesh && !edges.has(mesh.geometry)) edges.set(mesh.geometry, new THREE.EdgesGeometry(mesh.geometry, 30))
          })
          geoms.set(m.id, { scene: gltf.scene, edges })
          done++
          if (!disposed) setProgress(done / manifest.meshes.length)
        }),
      )
      if (disposed) return
      const floors: FloorObj[] = []
      for (const f of manifest.floors) {
        const src = geoms.get(f.mesh)
        if (!src) continue
        const g = src.scene.clone(true)
        const mat = new THREE.MeshStandardMaterial({ color: C_BASE.clone(), roughness: 0.85, metalness: 0, transparent: true, opacity: 1 })
        const lines: THREE.LineSegments[] = []
        const items: FloorObj['meshes'] = []
        const orig = origCache()
        g.traverse((o) => {
          const mesh = o as THREE.Mesh
          if (!mesh.isMesh) return
          items.push({ mesh, orig: orig(Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) })
          mesh.material = mat
          mesh.userData.floorId = f.id
          const e = src.edges.get(mesh.geometry)
          if (e) {
            const ls = new THREE.LineSegments(e, lineMat)
            ls.raycast = () => {}
            mesh.add(ls)
            lines.push(ls)
          }
        })
        const group = new THREE.Group()
        group.add(g)
        group.position.y = f.offsetY
        root.add(group)
        floors.push({ id: f.id, tower: f.tower, level: f.level, floor: f.floor, offsetY: f.offsetY, group, mat, lines, meshes: items })
      }
      // 置中：底部貼地、平面中心在原點
      const box = new THREE.Box3().setFromObject(root)
      const center = box.getCenter(new THREE.Vector3())
      root.position.set(-center.x, -box.min.y, -center.z)
      root.updateMatrixWorld(true)
      attachWindows(floors)
      floorsRef.current = floors
      fit()
      setReady(true)
    })().catch((e) => console.error('[building]', e))

    // 互動：滑過顯示樓層、點擊選取樓層
    const ray = new THREE.Raycaster()
    const ndc = new THREE.Vector2()
    const hit = (ev: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect()
      ndc.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1)
      ray.setFromCamera(ndc, camera)
      const vis = floorsRef.current.filter((f) => f.group.visible).map((f) => f.group)
      const h = ray.intersectObjects(vis, true)[0]
      return h ? { id: h.object.userData.floorId as string, x: ev.clientX - rect.left, y: ev.clientY - rect.top } : null
    }
    let down: { x: number; y: number } | null = null
    const onMove = (ev: PointerEvent) => setHover(hit(ev))
    const onDown = (ev: PointerEvent) => (down = { x: ev.clientX, y: ev.clientY })
    const onUp = (ev: PointerEvent) => {
      if (!down || Math.hypot(ev.clientX - down.x, ev.clientY - down.y) > 4) return
      const h = hit(ev)
      const f = h && floorsRef.current.find((x) => x.id === h.id)
      if (f && f.tower !== 'PODIUM') useAppStore.getState().setFloorFilter({ tower: f.tower, level: f.level })
    }
    renderer.domElement.addEventListener('pointermove', onMove)
    renderer.domElement.addEventListener('pointerdown', onDown)
    renderer.domElement.addEventListener('pointerup', onUp)
    renderer.domElement.addEventListener('pointerleave', () => setHover(null))

    let raf = 0
    const loop = () => {
      if (flyAnim) {
        const k = Math.min(1, (performance.now() - flyAnim.start) / flyAnim.ms)
        const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2
        camera.position.lerpVectors(flyAnim.p0, flyAnim.p1, e)
        controls.target.lerpVectors(flyAnim.t0, flyAnim.t1, e)
        if (k === 1) flyAnim = null
      }
      controls.update()
      renderer.render(scene, camera)
      raf = requestAnimationFrame(loop)
    }
    loop()
    const ro = new ResizeObserver(() => {
      renderer.setSize(host.clientWidth, host.clientHeight)
      camera.aspect = host.clientWidth / host.clientHeight
      camera.updateProjectionMatrix()
      if (!userMoved) fit()
    })
    ro.observe(host)
    return () => {
      disposed = true
      cancelAnimationFrame(raf)
      ro.disconnect()
      controls.dispose()
      renderer.dispose()
      renderer.domElement.remove()
      ctxRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c?.id])

  // 顯示狀態：棟別、剖切、展開、選取／滑過著色
  useEffect(() => {
    // 分層展開以「該棟第幾層」計算間距（屋頂層的 level 代碼可能很大）
    const rank = new Map<string, number>()
    for (const t of new Set(floorsRef.current.map((f) => f.tower))) {
      floorsRef.current
        .filter((f) => f.tower === t)
        .sort((a, b) => a.level - b.level)
        .forEach((f, i) => rank.set(f.id, i))
    }
    for (const f of floorsRef.current) {
      const isPodium = f.tower === 'PODIUM'
      const visible = (tower === 'ALL' || f.tower === tower || isPodium) && (isPodium || f.level <= cut || (f.level > maxLevel && cut >= maxLevel))
      f.group.visible = visible
      f.group.position.y = f.offsetY + (explode && !isPodium ? (rank.get(f.id) ?? 0) * EXPLODE_GAP : 0)
      const isSel = !!sel && f.tower === sel.tower && f.level === sel.level
      const isHover = hover?.id === f.id
      const onSale = saleByFloor.get(`${f.tower}|${f.level}`) ?? 0
      f.mat.color.copy(isSel ? C_SEL : isHover ? C_HOVER : isPodium ? C_PODIUM : onSale && !sel ? C_SALE : C_BASE)
      // 室內檢視＝掀開樓上：同棟較高樓層與選取層外殼隱藏，下方樓層與其他棟照常顯示
      const above = interior && !!sel && f.tower === sel.tower && (walk ? f.level === sel.level : f.level >= sel.level) && !isPodium
      if (above) f.group.visible = false
      const dim = !interior && ghost && !!sel && !isSel && !isHover
      if (interior && !above) f.mat.color.copy(isPodium ? C_PODIUM : C_BASE)
      f.mat.color.lerp(C_NIGHT, nightQ * (isSel ? 0.25 : 0.82))
      if (f.win) { f.win.uLift.value = f.group.position.y - f.offsetY; f.win.uDim.value = dim ? 0.12 : 1 }
      f.mat.opacity = dim ? (nightQ > 0.5 ? 0.1 : 0.18) : 1
      f.mat.depthWrite = !dim
      for (const l of f.lines) l.visible = !dim && matMode === 'white'
      for (const { mesh, orig } of f.meshes) {
        mesh.material = matMode === 'white' ? f.mat : orig
        if (matMode !== 'original') continue
        const om = orig as THREE.MeshStandardMaterial
        if (om.emissive) om.emissive.copy(isSel ? C_SEL : isHover ? C_HOVER : new THREE.Color(0)).multiplyScalar(isSel ? 0.55 : isHover ? 0.35 : 0)
        om.transparent = dim || !!om.userData.baseTransparent
        om.opacity = dim ? 0.15 : om.userData.baseOpacity ?? 1
        om.depthWrite = !dim
        om.needsUpdate = true
      }
    }
  }, [ready, tower, cut, explode, ghost, matMode, sel?.tower, sel?.level, hover?.id, saleByFloor, maxLevel, interior, nightQ, !!walk])

  // 時段光線：太陽方位、天空與地面色、夜間窗戶燈光
  useEffect(() => {
    const ctx = ctxRef.current
    if (!ctx) return
    const { az, el, night, dusk } = light
    ctx.sun.position.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).multiplyScalar(300)
    const day = 1 - night
    ctx.sun.intensity = 0.25 + 1.45 * day - 0.4 * dusk * day
    ctx.sun.color.set('#ffffff').lerp(new THREE.Color('#ffb27a'), dusk * 0.9).lerp(new THREE.Color('#8ea2d8'), night)
    ctx.hemi.intensity = 0.45 + 1.15 * day
    ctx.hemi.color.set('#ffffff').lerp(new THREE.Color('#ffd6b8'), dusk * 0.6).lerp(new THREE.Color('#5a6a96'), night)
    ctx.hemi.groundColor.set('#b7c4bd').lerp(new THREE.Color('#1c2333'), night)
    ctx.fill.intensity = 0.5 * day + 0.1
    const bg = new THREE.Color('#f1f0ec').lerp(new THREE.Color('#e9c9a8'), dusk * 0.75).lerp(new THREE.Color('#0e1626'), night)
    ctx.scene.background = bg
    ;(ctx.scene.fog as THREE.Fog).color.copy(bg)
    ctx.ground.color.set('#e3ebe7').lerp(new THREE.Color('#d9c2a6'), dusk * 0.5).lerp(new THREE.Color('#182131'), night)
    ;(ctx.grid.material as THREE.Material).opacity = 0.6 - 0.45 * night
    NIGHT.value = night
  }, [light, ready])

  // ▶ 播放：一秒走一小時，從現在拉到夜晚
  useEffect(() => {
    if (!playing) return
    const id = setInterval(() => {
      const h = useUiStore.getState().hour + 0.1
      if (h >= 23.9) { setPlaying(false); return }
      useUiStore.getState().setHour(h)
    }, 100)
    return () => clearInterval(id)
  }, [playing])

  // 點一戶：選取樓層並把鏡頭飛到該層
  const flyToFloor = (tw: string, lv: number) => {
    const ctx = ctxRef.current
    const f = floorsRef.current.find((x) => x.tower === tw && x.level === lv)
    if (!ctx || !f) return
    const box = new THREE.Box3().setFromObject(f.group)
    const center = box.getCenter(new THREE.Vector3())
    const r = Math.max(20, box.getSize(new THREE.Vector3()).length() / 2)
    const dir = ctx.camera.position.clone().sub(ctx.controls.target).setY(0).normalize()
    if (!isFinite(dir.x)) dir.set(0.7, 0, 0.7)
    const cam = ctx.camera
    const vHalf = THREE.MathUtils.degToRad(cam.fov / 2)
    const dist = (r / Math.sin(Math.min(vHalf, Math.atan(Math.tan(vHalf) * cam.aspect)))) * 1.5
    ctx.fly(center.clone().addScaledVector(dir.multiplyScalar(Math.cos(0.42)), dist).add(new THREE.Vector3(0, dist * Math.sin(0.42), 0)), center)
  }
  const pickUnit = (id: string) => {
    const u = s.units.find((x) => x.id === id)
    if (!u) return
    setPick(id)
    setWalk(null)
    if (interior && sel && (sel.tower !== u.tower || sel.level !== u.level)) setInterior(false)
    s.setFloorFilter({ tower: u.tower, level: u.level })
    flyToFloor(u.tower, u.level)
  }

  // 室內檢視：載入 Blender 處理好的室內 GLB（切開天花板、隔間、家具、材質），整層抽出並標示各戶
  const canInterior = !!sel && (sel.tower === 'T1' || sel.tower === 'T2') && sel.level >= 3 && sel.level <= 33 && c?.id === 'A11'
  useEffect(() => {
    if (!interior) return
    const ctx = ctxRef.current
    const man = manifestRef.current
    if (!ctx || !man || !sel || !canInterior) { setInterior(false); return }
    let disposed = false
    let raf = 0
    const group = new THREE.Group()
    const labels: { el: HTMLButtonElement; p: THREE.Vector3 }[] = []
    setIntBusy(true)
    ;(async () => {
      const base = `${import.meta.env.BASE_URL}models/interior/${sel.tower}`
      const [url, meta] = await Promise.all([resolveAsset(`${base}.glb`), fetch(`${base}.json`).then((r) => r.json())])
      const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url)
      if (disposed) return
      const ref = man.floors.find((f) => f.tower === sel.tower && f.level === 15)
      const cur = man.floors.find((f) => f.tower === sel.tower && f.level === sel.level)
      const dy = cur && ref ? cur.minY - ref.minY : 0
      gltf.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined
        if (m?.map) { m.map.anisotropy = 8; m.map.colorSpace = THREE.SRGBColorSpace }
      })
      group.add(gltf.scene)
      group.position.y = dy
      ctx.root.add(group)
      // 夜間室內燈：每戶一盞暖光
      const lamps: THREE.PointLight[] = []
      for (const u of meta.units as { x: number; y: number; z: number }[]) {
        const pl = new THREE.PointLight('#ffd7a0', 0, 14, 1.6)
        pl.position.set(u.x, u.y + 1.1, u.z)
        group.add(pl)
        lamps.push(pl)
      }
      group.userData.lamps = lamps
      interiorMetaRef.current = { group, units: meta.units }
      const host = labelHostRef.current
      const st = useAppStore.getState()
      for (const u of meta.units as { code: string; x: number; y: number; z: number }[]) {
        if (!host) break
        const unitRow = st.units.find((x) => x.tower === sel.tower && x.level === sel.level && x.code === u.code)
        const el = document.createElement('button')
        const status = unitRow?.status === 'on-sale' ? '銷售中' : unitRow?.status === 'reserved' ? '保留' : '已售'
        el.className = `bv-unit-label ${unitRow?.status === 'on-sale' ? 'on' : ''}`
        const t = document.createElement('b'); t.textContent = `${sel.level}F-${u.code}`
        const d = document.createElement('span'); d.textContent = unitRow ? `${unitRow.layout.slice(0, 2)}・${unitRow.area} 坪・${status}` : ''
        const go = document.createElement('i'); go.textContent = '走進這一戶 →'
        el.append(t, d, go)
        el.addEventListener('click', () => { if (unitRow) setPick(unitRow.id); setWalk({ code: u.code, view: 0 }) })
        host.appendChild(el)
        labels.push({ el, p: new THREE.Vector3(u.x, u.y, u.z) })
      }
      setIntBusy(false)
      // 掀開樓上後，從斜上方看整層
      group.updateMatrixWorld(true)
      const box = new THREE.Box3().setFromObject(gltf.scene)
      const center = box.getCenter(new THREE.Vector3())
      const r = box.getSize(new THREE.Vector3()).length() / 2
      const cam = ctx.camera
      const vHalf = THREE.MathUtils.degToRad(cam.fov / 2)
      const hHalf = Math.atan(Math.tan(vHalf) * cam.aspect)
      const dist = (r / Math.sin(Math.min(vHalf, hHalf))) * 1.0
      ctx.fly(center.clone().addScaledVector(new THREE.Vector3(0.45, 0.85, 0.5).normalize(), dist), center, 1200)
      const t0 = performance.now()
      const v = new THREE.Vector3()
      const tick = (now: number) => {
        const k = Math.min(1, (now - t0) / 1250)
        for (const pl of lamps) pl.intensity = 0.4 + NIGHT.value * 9
        const rect = ctx.renderer.domElement.getBoundingClientRect()
        for (const l of labels) {
          v.copy(l.p).applyMatrix4(group.matrixWorld).project(ctx.camera)
          const vis = v.z < 1 && k === 1 && !walkRef.current
          l.el.style.display = vis ? '' : 'none'
          l.el.style.transform = `translate(-50%, -100%) translate(${((v.x + 1) / 2) * rect.width}px, ${((1 - v.y) / 2) * rect.height}px)`
        }
        raf = requestAnimationFrame(tick)
      }
      raf = requestAnimationFrame(tick)
    })().catch((e) => { console.error('[interior]', e); setIntBusy(false); setInterior(false) })
    return () => {
      disposed = true
      cancelAnimationFrame(raf)
      ctx.root.remove(group)
      interiorMetaRef.current = null
      setWalk(null)
      for (const l of labels) l.el.remove()
      setTimeout(() => ctxRef.current?.fit(), 30)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interior, sel?.tower, sel?.level])

  // 走進戶內：第一人稱原地環視
  useEffect(() => {
    const ctx = ctxRef.current
    const meta = interiorMetaRef.current
    if (!ctx || !meta || !walk) return
    const u = meta.units.find((x) => x.code === walk.code)
    if (!u) return
    meta.group.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(meta.group)
    const mid = box.getCenter(new THREE.Vector3())
    const p = new THREE.Vector3(u.x, u.y + 0.3, u.z).applyMatrix4(meta.group.matrixWorld)
    const out = p.clone().sub(mid).setY(0)
    if (out.lengthSq() < 0.01) out.set(1, 0, 0)
    out.normalize()
    const eye = walk.view === 1 ? p.clone().addScaledVector(out, 3.2) : walk.view === 2 ? p.clone().addScaledVector(out, 2.6) : p.clone()
    const look = walk.view === 2 ? out.clone().negate() : out.clone()
    const c = ctx.controls
    const cam = ctx.camera
    const prev = { min: c.minDistance, max: c.maxDistance, pan: c.enablePan, zoom: c.enableZoom, pol: c.maxPolarAngle, fov: cam.fov, near: cam.near }
    c.minDistance = 0.05
    c.maxDistance = 0.6
    c.enablePan = false
    c.enableZoom = false
    c.maxPolarAngle = Math.PI * 0.85
    cam.fov = 62
    cam.near = 0.05
    cam.updateProjectionMatrix()
    ctx.fly(eye, eye.clone().addScaledVector(look, 0.3), 1300)
    return () => {
      c.minDistance = prev.min
      c.maxDistance = prev.max
      c.enablePan = prev.pan
      c.enableZoom = prev.zoom
      c.maxPolarAngle = prev.pol
      cam.fov = prev.fov
      cam.near = prev.near
      cam.updateProjectionMatrix()
    }
  }, [walk?.code, walk?.view])
  useEffect(() => {
    if (!pendingWalk || !interior || intBusy) return
    const t = setTimeout(() => {
      if (interiorMetaRef.current) { setWalk({ code: pendingWalk, view: 0 }); setPendingWalk(null) }
    }, 1300)
    return () => clearTimeout(t)
  }, [pendingWalk, interior, intBusy])
  const leaveWalk = () => {
    setWalk(null)
    const meta = interiorMetaRef.current
    const ctx = ctxRef.current
    if (!meta || !ctx) return
    const box = new THREE.Box3().setFromObject(meta.group)
    const center = box.getCenter(new THREE.Vector3())
    const r = box.getSize(new THREE.Vector3()).length() / 2
    ctx.fly(center.clone().addScaledVector(new THREE.Vector3(0.45, 0.85, 0.5).normalize(), r * 2.3), center, 1100)
  }

  // 分層展開或切換棟別後重新取景
  useEffect(() => {
    if (!ready) return
    const t = setTimeout(() => ctxRef.current?.fit(), 60)
    return () => clearTimeout(t)
  }, [ready, explode, tower])

  if (!c?.model) return null
  const towerLabel = (id: string) => (id === 'PODIUM' ? '裙樓' : (towers.find((t) => t.id === id)?.label ?? id))
  const hoverInfo = hover && floorsRef.current.find((f) => f.id === hover.id)
  const pickRow = pick ? s.units.find((u) => u.id === pick) ?? null : null
  const canPickInterior = !!pickRow && (pickRow.tower === 'T1' || pickRow.tower === 'T2') && pickRow.level >= 3 && pickRow.level <= 33 && c?.id === 'A11'

  return (
    <div className="absolute inset-0 z-20 overflow-hidden bg-[#f1f0ec]" data-testid="building-viewer">
      <div ref={hostRef} className="absolute inset-0" />
      <div ref={labelHostRef} className="pointer-events-none absolute inset-0 overflow-hidden" />
      {interior && !intBusy && !walk && (
        <div className="pointer-events-none absolute bottom-[72px] left-3 right-3 rounded-2xl bg-white/90 px-3 py-1.5 text-center text-[10px] text-ink-muted shadow-card md:bottom-[100px] md:left-1/2 md:right-auto md:-translate-x-1/2 md:rounded-full md:px-4 md:text-[11px]">掀開樓上看格局：室內隔間與家具為示意配置；點各戶標籤可走進該戶</div>
      )}

      {/* 上方工具列 */}
      <div className={`no-scrollbar absolute left-3 right-3 top-[84px] flex flex-nowrap items-center gap-2 overflow-x-auto pb-1 md:right-16 md:top-[92px] md:flex-wrap md:overflow-visible [&>*]:shrink-0 ${tabOpen ? 'md:left-[432px]' : 'md:left-4'}`}>
        <button className="btn-ghost py-1.5 text-xs shadow-card" data-testid="close-building" onClick={() => s.closeBuilding()}>
          ← 返回圖台
        </button>
        <div className="serif rounded-full bg-white/95 px-3.5 py-1.5 text-sm font-bold text-ink shadow-card">
          單棟檢視 · {c.name}
          <span className="ml-2 font-sans text-xs font-normal text-ink-muted">BIM 分層模型</span>
        </div>
        <div className="flex items-center gap-2 rounded-lg bg-white/95 px-2 py-1 text-xs shadow-card" data-testid="bv-time">
          <button className="grid h-6 w-6 place-items-center rounded-full bg-ink text-[10px] text-white" aria-label={playing ? '暫停' : '播放'} onClick={() => setPlaying(!playing)}>
            {playing ? '❚❚' : '▶'}
          </button>
          <input type="range" min={5} max={23.75} step={0.25} value={Math.min(23.75, Math.max(5, hour))} onChange={(e) => { setPlaying(false); useUiStore.getState().setHour(Number(e.target.value)) }} className="w-24 accent-gold md:w-32" data-testid="bv-hour" />
          <b className="w-10 tabular-nums">{fmtHour(hour)}</b>
        </div>
        <div className="flex overflow-hidden rounded-lg border border-slate-200 bg-white text-xs shadow-card">
          {[{ id: 'ALL', label: '全部' }, ...towers.map((t) => ({ id: t.id, label: t.label || t.id }))].map((t) => (
            <button key={t.id} data-testid={`bv-tower-${t.id}`} className={`px-2.5 py-1.5 font-medium ${tower === t.id ? 'bg-ink text-white' : 'hover:bg-brand-soft'}`} onClick={() => setTower(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 rounded-lg bg-white/95 px-2.5 py-1.5 text-xs shadow-card">
          剖切至
          <input data-testid="bv-cut" type="range" min={3} max={maxLevel} value={Math.min(cut, maxLevel)} onChange={(e) => setCut(Number(e.target.value))} className="w-28 accent-brand" />
          <b className="w-8">{Math.min(cut, maxLevel)}F</b>
        </label>
        <label className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-white/95 px-2.5 py-1.5 text-xs shadow-card">
          <input type="checkbox" className="accent-brand" data-testid="bv-explode" checked={explode} onChange={(e) => setExplode(e.target.checked)} />
          分層展開
        </label>
        <label className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-white/95 px-2.5 py-1.5 text-xs shadow-card">
          <input type="checkbox" className="accent-brand" checked={ghost} onChange={(e) => setGhost(e.target.checked)} />
          其他樓層半透明
        </label>
        <div className="flex overflow-hidden rounded-lg border border-slate-200 bg-white text-xs shadow-card">
          {([['white', '白模'], ['original', '原始材質']] as const).map(([k, label]) => (
            <button key={k} data-testid={`bv-mat-${k}`} className={`px-2.5 py-1.5 font-medium ${matMode === k ? 'bg-ink text-white' : 'hover:bg-brand-soft'}`} onClick={() => setMatMode(k)}>
              {label}
            </button>
          ))}
        </div>
        <button className="btn-ghost py-1.5 text-xs shadow-card" onClick={() => ctxRef.current?.fit()}>
          重設視角
        </button>
        {canInterior && (
          <button className={`py-1.5 text-xs shadow-card ${interior ? 'btn-ghost' : 'btn rounded-lg bg-gold text-white hover:opacity-90'}`} data-testid="bv-interior" disabled={intBusy} onClick={() => setInterior(!interior)}>
            {intBusy ? '載入室內…' : interior ? '收回樓層' : `看 ${towerLabel(sel!.tower)} ${sel!.level}F 室內`}
          </button>
        )}
        {sel && (
          <button className="btn-primary py-1.5 text-xs shadow-card" data-testid="bv-viewshed" onClick={() => s.runViewshed()}>
            🔭 從 {towerLabel(sel.tower)} {sel.level > 90 ? 'RF' : `${sel.level}F`} 做視野分析
          </button>
        )}
      </div>

      {/* 戶別格子：每層一列、每戶一格；金框＝可售，點一戶飛過去 */}
      {ready && !walk && !(isNarrow && interior) && (
        <div ref={gridRef} className="absolute bottom-[84px] right-3 top-[140px] flex flex-col overflow-hidden rounded-2xl bg-white/92 shadow-float backdrop-blur md:bottom-[100px] md:top-[150px]" data-testid="bv-floor-index">
          <div className="flex items-center gap-2 border-b border-slate-100 px-2.5 py-1.5 text-[10px] text-ink-muted">
            <span className="flex items-center gap-1"><i className="inline-block h-2.5 w-2.5 rounded-[3px] border-[1.5px] border-gold" />可售</span>
            <span className="flex items-center gap-1"><i className="inline-block h-2.5 w-2.5 rounded-[3px] border border-dashed border-slate-400" />保留</span>
            <span className="flex items-center gap-1"><i className="inline-block h-2.5 w-2.5 rounded-[3px] bg-slate-200" />已售</span>
          </div>
          <div className="flex gap-2 overflow-y-auto p-2">
            {towers
              .filter((t) => (tower === 'ALL' || t.id === tower) && (!isNarrow || t.id === (tower !== 'ALL' ? tower : sel?.tower ?? towers[0]?.id)))
              .map((t) => (
                <div key={t.id} className="flex flex-col gap-[3px]">
                  <div className="serif sticky top-0 z-10 bg-white/95 pb-1 text-center text-[12px] font-bold text-ink">{t.label}</div>
                  {Array.from({ length: t.toFloor - t.fromFloor + 1 }, (_, i) => t.toFloor - i).map((lv) => {
                    const on = sel?.tower === t.id && sel.level === lv
                    const us = unitsByFloor.get(`${t.id}|${lv}`) ?? []
                    return (
                      <div key={lv} className={`flex items-center gap-[3px] rounded-md px-0.5 ${on ? 'bg-brand/10' : ''}`}>
                        <button
                          data-testid={`bv-floor-${t.id}-${lv}`}
                          onClick={() => { s.setFloorFilter({ tower: t.id, level: lv }); flyToFloor(t.id, lv) }}
                          className={`w-7 text-right text-[10px] tabular-nums ${on ? 'font-bold text-brand' : 'text-ink-faint hover:text-ink'}`}
                        >
                          {lv}F
                        </button>
                        {us.map((u) => (
                          <button
                            key={u.id}
                            data-testid={`bv-unit-${u.id}`}
                            title={`${lv}F-${u.code} ${u.layout} ${u.area} 坪`}
                            onClick={() => pickUnit(u.id)}
                            className={`h-[18px] w-[22px] rounded-[4px] text-[9px] font-semibold tabular-nums transition md:w-[26px] ${
                              pick === u.id
                                ? 'bg-gold text-white'
                                : u.status === 'on-sale'
                                  ? 'border-[1.5px] border-gold text-[#a8823a] hover:bg-gold-soft'
                                  : u.status === 'reserved'
                                    ? 'border border-dashed border-slate-400 text-ink-faint'
                                    : 'bg-slate-100 text-slate-300'
                            }`}
                          >
                            {u.code.replace(/^[A-Z]/, '0')}
                          </button>
                        ))}
                      </div>
                    )
                  })}
                </div>
              ))}
          </div>
        </div>
      )}

      {/* 點選的這一戶 */}
      {pickRow && !walk && !interior && (
        <div className="absolute bottom-[84px] left-3 right-3 z-10 rounded-2xl bg-white p-3 shadow-float md:bottom-auto md:left-auto md:right-[calc(var(--gw)+22px)] md:top-[150px] md:w-[240px]" style={{ ['--gw' as string]: `${gridW}px` }} data-testid="bv-pick">
          <div className="flex items-start justify-between">
            <div>
              <div className="serif text-lg font-bold text-ink">{towerLabel(pickRow.tower)} {pickRow.level}F-{pickRow.code}</div>
              <span className={`mt-0.5 inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${pickRow.status === 'on-sale' ? 'bg-gold-soft text-[#a8823a]' : 'bg-slate-100 text-ink-muted'}`}>
                {pickRow.status === 'on-sale' ? '可售' : pickRow.status === 'reserved' ? '保留' : '已售'}
              </span>
            </div>
            <button className="text-ink-faint hover:text-ink" aria-label="關閉" onClick={() => setPick(null)}>✕</button>
          </div>
          <div className="mt-2 grid grid-cols-3 gap-1 text-center">
            <div><div className="text-[10px] text-ink-faint">格局</div><div className="text-[12px] font-bold">{pickRow.layout.slice(0, 4)}</div></div>
            <div><div className="text-[10px] text-ink-faint">坪數</div><div className="text-[12px] font-bold">{pickRow.area} 坪</div></div>
            <div><div className="text-[10px] text-ink-faint">總價</div><div className="text-[12px] font-bold">{pickRow.price ? `${pickRow.price} 萬` : '待公告'}</div></div>
          </div>
          <div className="mt-3 flex gap-1.5">
            {canPickInterior ? (
              <button
                className="btn flex-1 rounded-lg bg-brand py-1.5 text-xs font-semibold text-white"
                data-testid="bv-walkin"
                onClick={() => { if (!interior) setInterior(true); setPendingWalk(pickRow.code) }}
              >
                走進這一戶
              </button>
            ) : null}
            <button className="btn-ghost flex-1 py-1.5 text-xs" onClick={() => s.selectUnit(pickRow.id)}>戶別資料</button>
          </div>
          <p className="mt-2 text-[10px] text-ink-faint">室內為示意配置</p>
        </div>
      )}

      {/* 走進戶內：房間切換 */}
      {walk && (
        <div className="absolute bottom-[84px] left-1/2 z-10 flex -translate-x-1/2 overflow-hidden rounded-full bg-white/95 text-xs shadow-float md:bottom-[100px]" data-testid="bv-walkbar">
          <button className="whitespace-nowrap px-3 py-2 text-ink-muted hover:bg-slate-100" onClick={leaveWalk}>‹ 回到 {sel?.level}F</button>
          {['客廳', '窗邊', '回頭看'].map((n, i) => (
            <button key={n} data-testid={`bv-view-${i}`} className={`whitespace-nowrap px-3 py-2 font-semibold ${walk.view === i ? 'bg-brand text-white' : 'hover:bg-brand-soft'}`} onClick={() => setWalk({ ...walk, view: i })}>
              {n}
            </button>
          ))}
        </div>
      )}

      {hoverInfo && hover && (
        <div className="pointer-events-none absolute rounded-md bg-ink/85 px-2 py-1 text-xs text-white" style={{ left: hover.x + 14, top: hover.y + 10 }}>
          {towerLabel(hoverInfo.tower)} {hoverInfo.tower === 'PODIUM' ? '' : hoverInfo.floor}
          {hoverInfo.tower !== 'PODIUM' && ` · 銷售中 ${saleByFloor.get(`${hoverInfo.tower}|${hoverInfo.level}`) ?? 0} 戶`}
        </div>
      )}

      {!ready && (
        <div className="absolute inset-0 grid place-items-center">
          <div className="rounded-xl bg-white px-5 py-3 text-sm shadow-card">{c.model.kind === 'upload' ? '載入 BIM 模型並依樓層切分…' : '載入 BIM 分層模型…'} {Math.round(progress * 100)}%</div>
        </div>
      )}

      <div className="pointer-events-none absolute bottom-[72px] left-3 right-24 hidden text-[10px] text-ink-faint md:block md:bottom-[96px]">
        拖曳旋轉、滾輪縮放、右鍵平移；點樓層或右側樓層索引，右方列出該層戶別。金色數字＝該層銷售中戶數。3D 為 PoC 替代模型。
      </div>
    </div>
  )
}
