// 單棟檢視（three.js）：點選地圖上的 BIM 模型後切換到單一建物，
// 可環繞檢視、依棟別篩選、剖切樓層、分層展開，點樓層即在右側列出該層戶別。
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { getModelUrl } from '@/utils/modelStore'
import { useUiStore } from '@/store/useUiStore'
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

export default function BuildingViewer() {
  const s = useAppStore()
  const tabOpen = useUiStore((u) => !!u.tab)
  const c = selectedCommunity(s)
  const unit = selectedUnit(s)
  const hostRef = useRef<HTMLDivElement>(null)
  const floorsRef = useRef<FloorObj[]>([])
  const ctxRef = useRef<{ renderer: THREE.WebGLRenderer; camera: THREE.PerspectiveCamera; controls: OrbitControls; root: THREE.Group; fit: () => void } | null>(null)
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

    scene.add(new THREE.HemisphereLight('#ffffff', '#b7c4bd', 1.6))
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
    const ground = new THREE.Mesh(new THREE.CircleGeometry(200, 64), new THREE.MeshBasicMaterial({ color: '#e3ebe7' }))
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
    ctxRef.current = { renderer, camera, controls, root, fit }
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
      const dim = (ghost && !!sel && !isSel && !isHover) || interior
      // 室內檢視時其他樓層全部隱藏，只留抽出的這一層
      if (interior) f.group.visible = false
      f.mat.opacity = interior ? 0.1 : dim ? 0.18 : 1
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
  }, [ready, tower, cut, explode, ghost, matMode, sel?.tower, sel?.level, hover?.id, saleByFloor, maxLevel, interior])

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
      // 整層抽出：沿 +X 滑出塔外
      const box0 = new THREE.Box3().setFromObject(gltf.scene)
      const slide = box0.max.x - box0.min.x + 14
      const t0 = performance.now()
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
        el.append(t, d)
        el.addEventListener('click', () => unitRow && useAppStore.getState().selectUnit(unitRow.id))
        host.appendChild(el)
        labels.push({ el, p: new THREE.Vector3(u.x, u.y, u.z) })
      }
      setIntBusy(false)
      const v = new THREE.Vector3()
      const tick = (now: number) => {
        const k = Math.min(1, (now - t0) / 1100)
        const e = 1 - Math.pow(1 - k, 3)
        group.position.x = slide * e
        group.position.y = dy + Math.sin(Math.PI * e) * 4
        if (k === 1 && !group.userData.fitted) {
          group.userData.fitted = true
          const box = new THREE.Box3().setFromObject(group)
          const center = box.getCenter(new THREE.Vector3())
          const r = box.getSize(new THREE.Vector3()).length() / 2
          const cam = ctx.camera
          const vHalf = THREE.MathUtils.degToRad(cam.fov / 2)
          const hHalf = Math.atan(Math.tan(vHalf) * cam.aspect)
          const dist = (r / Math.sin(Math.min(vHalf, hHalf))) * 1.05
          ctx.controls.target.copy(center)
          cam.position.copy(center).addScaledVector(new THREE.Vector3(0.28, 0.9, 0.34).normalize(), dist)
          cam.updateProjectionMatrix()
          ctx.controls.update()
        }
        const rect = ctx.renderer.domElement.getBoundingClientRect()
        for (const l of labels) {
          v.copy(l.p).applyMatrix4(group.matrixWorld).project(ctx.camera)
          const vis = v.z < 1 && k === 1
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
      for (const l of labels) l.el.remove()
      setTimeout(() => ctxRef.current?.fit(), 30)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interior, sel?.tower, sel?.level])

  // 分層展開或切換棟別後重新取景
  useEffect(() => {
    if (!ready) return
    const t = setTimeout(() => ctxRef.current?.fit(), 60)
    return () => clearTimeout(t)
  }, [ready, explode, tower])

  if (!c?.model) return null
  const towerLabel = (id: string) => (id === 'PODIUM' ? '裙樓' : (towers.find((t) => t.id === id)?.label ?? id))
  const hoverInfo = hover && floorsRef.current.find((f) => f.id === hover.id)

  return (
    <div className="absolute inset-0 z-20 overflow-hidden bg-[#f1f0ec]" data-testid="building-viewer">
      <div ref={hostRef} className="absolute inset-0" />
      <div ref={labelHostRef} className="pointer-events-none absolute inset-0 overflow-hidden" />
      {interior && !intBusy && (
        <div className="pointer-events-none absolute bottom-[72px] left-3 right-3 rounded-2xl bg-white/90 px-3 py-1.5 text-center text-[10px] text-ink-muted shadow-card md:bottom-[100px] md:left-1/2 md:right-auto md:-translate-x-1/2 md:rounded-full md:px-4 md:text-[11px]">室內隔間與家具為示意配置（PoC 替代模型，Blender 處理後轉 GLB）；點各戶標籤看戶別資料</div>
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

      {/* 樓層索引：每棟一欄，顯示銷售中戶數 */}
      {ready && !interior && (
        <div className="absolute bottom-[84px] right-3 top-[140px] md:top-[190px] flex gap-1.5 overflow-y-auto rounded-2xl bg-white/90 p-2 shadow-float backdrop-blur md:bottom-[100px]" data-testid="bv-floor-index">
          {towers
            .filter((t) => tower === 'ALL' || t.id === tower)
            .map((t) => (
              <div key={t.id} className="flex w-11 flex-col gap-0.5 md:w-14">
                <div className="sticky top-0 bg-white pb-1 text-center text-[11px] font-bold">{t.label}</div>
                {Array.from({ length: t.toFloor - t.fromFloor + 1 }, (_, i) => t.toFloor - i).map((lv) => {
                  const n = saleByFloor.get(`${t.id}|${lv}`) ?? 0
                  const on = sel?.tower === t.id && sel.level === lv
                  return (
                    <button
                      key={lv}
                      data-testid={`bv-floor-${t.id}-${lv}`}
                      onClick={() => s.setFloorFilter({ tower: t.id, level: lv })}
                      className={`flex items-center justify-between rounded px-1.5 py-0.5 text-[11px] ${on ? 'bg-brand font-bold text-white' : n ? 'text-ink hover:bg-gold-soft' : 'text-ink-faint hover:bg-slate-100'}`}
                    >
                      <span>{lv}F</span>
                      {n > 0 && <span className={`rounded-full px-1 text-[10px] ${on ? 'bg-gold-light text-brand' : 'bg-gold text-white'}`}>{n}</span>}
                    </button>
                  )
                })}
              </div>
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
