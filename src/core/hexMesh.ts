import type { Ring, TopologyMesh, TopologyMeta, Vec3 } from './fullerene'
import { checkedEmbedding } from './geometryCheck'

export type UV = [number, number]
const root3 = Math.sqrt(3)
export const flatHexagon: UV[] = [[1, 0], [0.5, root3 / 2], [-0.5, root3 / 2], [-1, 0], [-0.5, -root3 / 2], [0.5, -root3 / 2]]

export function graphenePosition(q: number, r: number): UV {
  return [1.5 * q, root3 * (r + q / 2)]
}

export function graphenePatch(radius: number, side = 1): TopologyMesh {
  const centers: UV[] = []
  for (let q = -radius; q <= radius; q++) {
    for (let r = -radius; r <= radius; r++) {
      if (Math.abs(q + r) <= radius) centers.push(graphenePosition(q, r))
    }
  }
  return checkedEmbedding(hexMesh({ id: 'graphene', surface: 'plane', doubleSided: true }, centers,
    flatHexagon, (u, v) => ({ x: side * u, y: side * v, z: 0 })))
}

const quantize = (n: number) => Math.round(n * 1e5)

/** Develop one lattice period before applying its quotient. Each cut bond has two distinct flat copies. */
export function developHexMesh(
  mesh: TopologyMesh, centers: UV[], corners: UV[], project: (u: number, v: number) => UV,
  periodWidth: number, radius: number,
) {
  const flatByUV = new Map<string, Vec3>(), canonical = new Map<Vec3, Vec3>()
  const copies = new Map<string, Map<string, [Vec3, Vec3]>>()
  const ids = new Map(mesh.atoms.map((p, i) => [p, i]))
  const flatIds = new Map<Vec3, number>()
  const edgeKey = (a: number, b: number) => a < b ? `${a}:${b}` : `${b}:${a}`
  const flatFaces = centers.map(([u, v], id) => {
    const ring = mesh.faces[id]
    const vertices = corners.map(([du, dv], i) => {
      const a = u + du, b = v + dv, key = quantize(a) + ',' + quantize(b)
      let point = flatByUV.get(key)
      if (!point) {
        const [x, y] = project(a, b)
        point = { x, y, z: 0 }
        flatByUV.set(key, point)
        flatIds.set(point, flatIds.size)
      }
      if (!canonical.has(ring.vertices[i])) canonical.set(ring.vertices[i], point)
      return point
    })
    vertices.forEach((a, i) => {
      const j = (i + 1) % vertices.length, b = vertices[j]
      const logical = edgeKey(ids.get(ring.vertices[i])!, ids.get(ring.vertices[j])!)
      let bond = copies.get(logical)
      if (!bond) { bond = new Map(); copies.set(logical, bond) }
      bond.set(edgeKey(flatIds.get(a)!, flatIds.get(b)!), [a, b])
    })
    const [x, y] = project(u, v)
    return { vertices, center: { x, y, z: 0 }, normal: { x: 0, y: 0, z: 1 } }
  })
  const points = [...flatByUV.values()]
  const xs = points.map(p => p.x), ys = points.map(p => p.y)
  const xmin = Math.min(...xs), xmax = Math.max(...xs), ymin = Math.min(...ys), ymax = Math.max(...ys)
  const scale = 2.55 / Math.max(xmax - xmin, ymax - ymin)
  const midX = (xmin + xmax) / 2, midY = (ymin + ymax) / 2
  const flat = (x: number, y: number): Vec3 => ({ x: (x - midX) * scale, y: (y - midY) * scale, z: 0 })
  for (const point of [...points, ...flatFaces.map(f => f.center)]) Object.assign(point, flat(point.x, point.y))
  mesh.flatAtoms = mesh.atoms.map(p => canonical.get(p)!)
  mesh.flatFaces = flatFaces
  mesh.seamEdges = [...copies.values()].filter(bond => bond.size === 2).flatMap(bond => [...bond.values()])
  mesh.unroll = { radius, periodStartX: -midX * scale, periodWidth: periodWidth * scale }
  if (mesh.meta.surface === 'cylinder') {
    const rulerY = ymin - .135 / scale
    mesh.chiralVector = [flat(0, rulerY), flat(periodWidth, rulerY)]
  } else {
    const left = xmin - .070 / scale, right = xmax + .070 / scale
    mesh.gluingArrows = [[flat(left, ymin), flat(left, ymax)], [flat(right, ymax), flat(right, ymin)]]
  }
  return mesh
}

export function hexMesh(
  shape: Omit<TopologyMeta, 'eulerChi' | 'boundaryEdges'>, centers: UV[], corners: UV[],
  embed: (u: number, v: number) => Vec3, onBoundaryBond?: (a: Vec3, b: Vec3) => void,
  atomKey?: (u: number, v: number) => string,
): TopologyMesh {
  const atoms: Vec3[] = [], atomIds = new Map<string, number>()
  const bonds = new Map<string, { ends: [Vec3, Vec3]; owners: number[] }>()
  function intern(u: number, v: number) {
    const p = embed(u, v)
    const key = atomKey ? atomKey(u, v) : [p.x, p.y, p.z].map(quantize).join(',')
    const existing = atomIds.get(key)
    if (existing !== undefined) return existing
    atomIds.set(key, atoms.length)
    return atoms.push(p) - 1
  }
  const faces = centers.map(([u, v], id): Ring => {
    const ids = corners.map(([du, dv]) => intern(u + du, v + dv))
    const vertices = ids.map(i => atoms[i])
    const center = { x: 0, y: 0, z: 0 }, area = { x: 0, y: 0, z: 0 }
    ids.forEach((a, i) => {
      const b = ids[(i + 1) % ids.length], p = atoms[a], q = atoms[b]
      center.x += p.x / 6
      center.y += p.y / 6
      center.z += p.z / 6
      area.x += p.y * q.z - p.z * q.y
      area.y += p.z * q.x - p.x * q.z
      area.z += p.x * q.y - p.y * q.x
      const key = a < b ? `${a}:${b}` : `${b}:${a}`
      const bond = bonds.get(key)
      if (bond) bond.owners.push(id)
      else bonds.set(key, { ends: [p, q], owners: [id] })
    })
    const length = Math.hypot(area.x, area.y, area.z)
    const normal = { x: area.x / length, y: area.y / length, z: area.z / length }
    return { id, kind: 'hexagon', center, normal, vertices, neighbors: [] }
  })
  let boundaryEdges = 0
  const edges: [Vec3, Vec3][] = []
  for (const { ends, owners } of bonds.values()) {
    edges.push(ends)
    if (owners.length === 1) {
      boundaryEdges++
      onBoundaryBond?.(...ends)
    } else if (owners.length === 2) {
      const [a, b] = owners
      faces[a].neighbors.push(b)
      faces[b].neighbors.push(a)
    } else throw new Error('A sheet bond must have one or two incident rings')
  }
  return { atoms, edges, faces, meta: { ...shape, boundaryEdges, eulerChi: atoms.length - edges.length + faces.length } }
}
