import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import draco3d from 'draco3dgltf'
import { MeshoptDecoder } from 'meshoptimizer'
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule(), 'meshopt.decoder': MeshoptDecoder })
await MeshoptDecoder.ready
const doc = await io.read(process.argv[2])
for (const e of doc.getRoot().listExtensionsUsed()) if (['KHR_draco_mesh_compression','EXT_meshopt_compression'].includes(e.extensionName)) e.dispose()
await io.write(process.argv[3], doc)
const r = doc.getRoot()
console.log('meshes', r.listMeshes().length, 'nodes', r.listNodes().length, 'mats', r.listMaterials().map(m=>m.getName()).slice(0,30).join(','))
