import type { Ring, TopologyMesh, TopologyMeta, Vec3 } from './fullerene'
import type { UV } from './hexMesh'
import { checkedEmbedding } from './geometryCheck'

export const vec = (x: number, y: number, z: number): Vec3 => ({ x, y, z })
export const add = (a: Vec3, b: Vec3) => vec(a.x + b.x, a.y + b.y, a.z + b.z)
export const sub = (a: Vec3, b: Vec3) => vec(a.x - b.x, a.y - b.y, a.z - b.z)
export const scale = (p: Vec3, s: number) => vec(p.x * s, p.y * s, p.z * s)
export const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z
export const cross = (a: Vec3, b: Vec3) => vec(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x)
export const unit = (p: Vec3) => scale(p, 1 / Math.hypot(p.x, p.y, p.z))

type Shape = Omit<TopologyMeta, 'eulerChi' | 'boundaryEdges'>
const kinds = ['triangle', 'square', 'pentagon', 'hexagon', 'heptagon', 'octagon'] as const

// Bond incidence and face adjacency depend only on logical atom IDs.
export function ringMesh<T>(
  shape: Shape, coordinates: T[], rings: number[][], embed: (p: T) => Vec3,
): TopologyMesh {
  const bonds = new Map<string, { ends: [number, number]; owners: number[] }>()
  const neighbors = rings.map(() => [] as number[])
  for (const [id, ring] of rings.entries()) {
    ring.forEach((a, j) => {
      const b = ring[(j + 1) % ring.length], key = a < b ? a + ':' + b : b + ':' + a
      const bond = bonds.get(key)
      if (bond) bond.owners.push(id)
      else bonds.set(key, { ends: [a, b], owners: [id] })
    })
  }
  let boundaryEdges = 0
  for (const { owners } of bonds.values()) {
    if (owners.length === 1) boundaryEdges++
    else if (owners.length === 2) {
      const [a, b] = owners
      neighbors[a].push(b)
      neighbors[b].push(a)
    } else throw new Error('A carbon bond must have one or two incident rings')
  }
  const atoms = coordinates.map(embed)
  const faces = rings.map((ring, id): Ring => {
    const vertices = ring.map(i => atoms[i])
    const center = scale(vertices.reduce(add, vec(0, 0, 0)), 1 / vertices.length)
    let area = vec(0, 0, 0)
    vertices.forEach((a, j) => { area = add(area, cross(a, vertices[(j + 1) % vertices.length])) })
    if (ring.length < 3 || ring.length > 12) throw new RangeError('碳环须有 3–12 个原子')
    const kind = kinds[ring.length - 3] ?? 'polygon'
    return { id, kind, vertices, center, normal: unit(area), neighbors: neighbors[id] }
  })
  const edges: [Vec3, Vec3][] = Array.from(bonds.values(), ({ ends: [a, b] }) => [atoms[a], atoms[b]])
  return { atoms, edges, faces, meta: { ...shape, boundaryEdges, eulerChi: atoms.length - edges.length + faces.length } }
}

export function surfaceMesh(shape: Shape, polygons: UV[][], embed: (p: UV) => Vec3): TopologyMesh {
  const coordinates: UV[] = [], indices = new Map<string, number>()
  const rings = polygons.map(polygon => polygon.map(p => {
    // Inputs are points in a chart. Rounding only absorbs error in circle
    // inversions and trigonometric seam folds; integer lattice keys stay exact.
    const key = Math.round(p[0] * 1e9) + ',' + Math.round(p[1] * 1e9)
    const known = indices.get(key)
    if (known !== undefined) return known
    indices.set(key, coordinates.length)
    return coordinates.push(p) - 1
  }))
  return checkedEmbedding(ringMesh(shape, coordinates, rings, embed))
}

export function ringCensus(mesh: TopologyMesh): [number, number][] {
  const counts = new Map<number, number>()
  for (const { vertices } of mesh.faces) counts.set(vertices.length, (counts.get(vertices.length) ?? 0) + 1)
  return [...counts].sort(([a], [b]) => a - b)
}

// These cycles lie in supporting planes perpendicular to n. Positive turns
// about the oriented normal put all their vertices in outward winding order.
export function aroundNormal(points: Vec3[], ids: number[], n: Vec3) {
  const tangent = unit(cross(Math.abs(n.z) < 0.9 ? vec(0, 0, 1) : vec(0, 1, 0), n))
  const bitangent = cross(n, tangent)
  const angle = (id: number) => Math.atan2(dot(points[id], bitangent), dot(points[id], tangent))
  return ids.sort((a, b) => angle(a) - angle(b))
}
