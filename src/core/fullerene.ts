import { add, aroundNormal, cross, dot, ringMesh, scale, sub, unit, vec } from './ringMesh'
import { checkedEmbedding } from './geometryCheck'

export interface Vec3 { x: number; y: number; z: number }
export interface Ring {
  id: number
  kind: 'triangle' | 'square' | 'pentagon' | 'hexagon' | 'heptagon' | 'octagon' | 'polygon'
  neighbors: number[]
  center: Vec3
  normal: Vec3
  vertices: Vec3[]
}
export type ModelId = 'graphene' | 'nanotube' | 'c60' | 'c240' | 'mobius'
  | 'c20' | 'c80' | 'c180' | 'c320' | 'c70' | 'c48' | 'nanocone' | 'biphenylene' | 'saddle' | 'torus' | 'conway'
export type PresetId = Exclude<ModelId, 'conway'>
export interface TopologyMeta {
  id: ModelId
  surface: 'plane' | 'cylinder' | 'sphere' | 'mobius' | 'cone' | 'saddle' | 'torus'
  doubleSided: boolean
  eulerChi: number
  boundaryEdges: number
  stoneWalesSteps?: number
  innerCoreRadius?: number
  innerCoreHeight?: number
  innerCoreCenterY?: number
}
export interface TopologyMesh {
  meta: TopologyMeta
  faces: Ring[]
  edges: [Vec3, Vec3][]
  atoms: Vec3[]
  /** Canonical flat representatives; cut atoms also have a second representative in flatFaces. */
  flatAtoms?: Vec3[]
  flatFaces?: Pick<Ring, 'center' | 'normal' | 'vertices'>[]
  seamEdges?: [Vec3, Vec3][]
  chiralVector?: [Vec3, Vec3]
  gluingArrows?: [Vec3, Vec3][]
  unroll?: { radius: number; periodStartX: number; periodWidth: number }
}
type Triangle = [number, number, number]
export type SubdivisionFrequency = 1 | 2 | 3 | 4

export function subdivideIcosahedron(k: SubdivisionFrequency) {
  const g = (1 + Math.sqrt(5)) / 2
  const base = [
    vec(-1, g, 0), vec(1, g, 0), vec(-1, -g, 0), vec(1, -g, 0),
    vec(0, -1, g), vec(0, 1, g), vec(0, -1, -g), vec(0, 1, -g),
    vec(g, 0, -1), vec(g, 0, 1), vec(-g, 0, -1), vec(-g, 0, 1),
  ].map(unit)
  const facets: Triangle[] = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ]
  const vertices: Vec3[] = [], triangles: Triangle[] = []
  const indices = new Map<string, number>()
  function intern(point: Vec3) {
    const p = unit(point)
    const key = [p.x, p.y, p.z].map(n => Math.round(n * 1e9)).join(',')
    const index = indices.get(key)
    if (index !== undefined) return index
    indices.set(key, vertices.length)
    return vertices.push(p) - 1
  }
  function emit(a: number, b: number, c: number) {
    const normal = cross(sub(vertices[b], vertices[a]), sub(vertices[c], vertices[a]))
    triangles.push(dot(normal, vertices[a]) > 0 ? [a, b, c] : [a, c, b])
  }
  for (const [a, b, c] of facets) {
    const point = (i: number, j: number) => intern(add(
      scale(base[a], (k - i - j) / k), add(scale(base[b], i / k), scale(base[c], j / k)),
    ))
    for (let i = 0; i < k; i++) {
      for (let j = 0; i + j < k; j++) {
        const u = point(i, j), v = point(i + 1, j), w = point(i, j + 1)
        emit(u, v, w)
        if (i + j + 1 < k) emit(v, point(i + 1, j + 1), w)
      }
    }
  }
  return { vertices, triangles }
}

export function generateFullerene(k: 1 | 2): TopologyMesh {
  const { vertices, triangles } = subdivideIcosahedron(k)
  const outgoing = vertices.map(() => new Map<number, number>())
  const atoms: Vec3[] = []
  function cut(u: number, v: number) {
    const index = outgoing[u].get(v)
    if (index !== undefined) return index
    const point = unit(add(scale(vertices[u], 2 / 3), scale(vertices[v], 1 / 3)))
    outgoing[u].set(v, atoms.length)
    return atoms.push(point) - 1
  }
  const triangleRings = triangles.map(([a, b, c]) =>
    [cut(a, b), cut(b, a), cut(b, c), cut(c, b), cut(c, a), cut(a, c)])
  const vertexRings = outgoing.map((cuts, u) => {
    return aroundNormal(vertices, [...cuts.keys()], vertices[u]).map(v => cuts.get(v)!)
  })
  return checkedEmbedding(ringMesh({ id: k === 1 ? 'c60' : 'c240', surface: 'sphere', doubleSided: false },
    atoms, [...vertexRings, ...triangleRings], p => p))
}
