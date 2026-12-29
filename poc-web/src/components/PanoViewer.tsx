// 自建 720 環景播放器：three.js 球面貼圖（等距長方投影），拖曳環視、滾輪縮放，不依賴外部環景平台
import { useEffect, useRef } from 'react'
import * as THREE from 'three'

export function PanoViewer({ src, onReady }: { src: string; onReady?: () => void }) {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = host.current
    if (!el) return
    const renderer = new THREE.WebGLRenderer({ antialias: true })
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))
    renderer.outputColorSpace = THREE.SRGBColorSpace
    el.appendChild(renderer.domElement)
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(75, 1, 0.1, 100)
    const geo = new THREE.SphereGeometry(50, 64, 32)
    geo.scale(-1, 1, 1)
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff })
    scene.add(new THREE.Mesh(geo, mat))
    new THREE.TextureLoader().load(src, (t) => {
      t.colorSpace = THREE.SRGBColorSpace
      mat.map = t
      mat.needsUpdate = true
      onReady?.()
    })
    let lon = 180, lat = -4, fov = 75, drag: { x: number; y: number; lon: number; lat: number } | null = null, idle = 0
    const size = () => {
      const w = el.clientWidth, h = el.clientHeight
      renderer.setSize(w, h)
      camera.aspect = w / Math.max(1, h)
      camera.updateProjectionMatrix()
    }
    size()
    const ro = new ResizeObserver(size)
    ro.observe(el)
    const down = (e: PointerEvent) => { drag = { x: e.clientX, y: e.clientY, lon, lat }; idle = 0; el.setPointerCapture(e.pointerId) }
    const move = (e: PointerEvent) => {
      if (!drag) return
      lon = drag.lon - (e.clientX - drag.x) * 0.12 * (fov / 75)
      lat = Math.max(-85, Math.min(85, drag.lat + (e.clientY - drag.y) * 0.12 * (fov / 75)))
    }
    const up = () => { drag = null }
    const wheel = (e: WheelEvent) => { e.preventDefault(); fov = Math.max(35, Math.min(95, fov + e.deltaY * 0.04)); camera.fov = fov; camera.updateProjectionMatrix() }
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('wheel', wheel, { passive: false })
    let raf = 0, last = performance.now()
    const loop = (now: number) => {
      const dt = (now - last) / 1000
      last = now
      idle += dt
      if (!drag && idle > 2.5) lon += dt * 4 // 閒置時緩慢自轉
      const phi = THREE.MathUtils.degToRad(90 - lat), th = THREE.MathUtils.degToRad(lon)
      camera.lookAt(Math.sin(phi) * Math.cos(th), Math.cos(phi), Math.sin(phi) * Math.sin(th))
      renderer.render(scene, camera)
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    ;(window as unknown as { __pano?: { set: (lo: number, la: number, f?: number) => void } }).__pano = {
      set: (lo, la, f) => { lon = lo; lat = la; idle = 0; if (f) { fov = f; camera.fov = f; camera.updateProjectionMatrix() } },
    }
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('wheel', wheel)
      renderer.dispose()
      mat.map?.dispose()
      geo.dispose()
      el.removeChild(renderer.domElement)
    }
  }, [src])
  return <div ref={host} className="h-full w-full cursor-grab touch-none active:cursor-grabbing" data-testid="pano-viewer" />
}
