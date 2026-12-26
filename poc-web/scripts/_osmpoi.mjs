import fs from 'node:fs'
import Pbf from 'pbf'
import { VectorTile } from '@mapbox/vector-tile'
const d = JSON.parse(fs.readFileSync(process.argv[2]))
console.log(d.layer, d.mime, Object.keys(d.tiles).length)
const out = []; const classes = {}
for (const [key, b64] of Object.entries(d.tiles)) {
  const [x, y] = key.split('/').slice(-2).map(Number)
  let buf = Buffer.from(b64, 'base64')
  if (buf[0] === 0x1f) buf = (await import('node:zlib')).gunzipSync(buf)
  const vt = new VectorTile(new Pbf(buf))
  if (out.length === 0 && Object.keys(classes).length === 0) console.log('layers', Object.keys(vt.layers), key)
  for (const ln of ['poi', 'transportation_name', 'aerodrome_label']) {
    const L = vt.layers[ln]; if (!L || ln !== 'poi') continue
    for (let i = 0; i < L.length; i++) {
      const f = L.feature(i); const g = f.toGeoJSON(x, y, 14)
      const p = f.properties; const k = `${p.class}/${p.subclass}`; classes[k] = (classes[k] || 0) + 1
      const c = g.geometry.type === 'Point' ? g.geometry.coordinates : null
      if (c && (p['name:zh-Hant'] || p['name:zh'] || p.name)) out.push({ name: p['name:zh-Hant'] || p['name:zh'] || p.name, cls: p.class, sub: p.subclass, lng: +c[0].toFixed(6), lat: +c[1].toFixed(6) })
    }
  }
}
console.log(Object.entries(classes).sort((a, b) => b[1] - a[1]).slice(0, 60).map(([k, v]) => `${k}:${v}`).join('  '))
console.log(out.length)
fs.writeFileSync(process.argv[3], JSON.stringify(out))
