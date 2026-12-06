import type { TopologyMesh } from './fullerene'
import { developHexMesh, hexMesh, type UV } from './hexMesh'
import { checkedEmbedding } from './geometryCheck'

const root3 = Math.sqrt(3)
const cellArea = root3 / 2
const tau = 2 * Math.PI
const minCircumference = 7.5
const maxCircumference = 14.5
const targetFaces = 84

// In units of a1/3, a2/3 these are the six vertices at radius 1/√3
// and angles 30°, 90°, …, 330°. Shared vertices then have identical integer coordinates.
const grapheneCorners: UV[] = [[1, 1], [-1, 2], [-2, 1], [-1, -1], [1, -2], [2, -1]]

function isPlayable(n: number, m: number) {
  const norm = n * n + n * m + m * m
  return Number.isInteger(n) && Number.isInteger(m) && n >= m && m >= 0
    && norm >= minCircumference ** 2 && norm <= maxCircumference ** 2
}

function checkedCircumference(n: number, m: number) {
  if (!isPlayable(n, m)) {
    throw new RangeError('CNT indices must satisfy n ≥ m ≥ 0 and 7.5 ≤ |Ch| ≤ 14.5')
  }
  return Math.hypot(n + m / 2, cellArea * m)
}

export interface ChiralVector {
  readonly n: number
  readonly m: number
  readonly circumference: number
  readonly type: '锯齿型 (Zigzag)' | '扶手椅型 (Armchair)' | '手性型 (Chiral)'
  readonly electronic: '金属性' | '半导体性'
  readonly thetaDeg: number
  readonly diameterNm: number
  readonly bandGapEv: number
}

export function describeChiralVector(n: number, m: number): ChiralVector {
  const circumference = checkedCircumference(n, m)
  const diameterNm = 0.246 * circumference / Math.PI
  const metallic = (n - m) % 3 === 0
  return {
    n, m, circumference,
    type: m === 0 ? '锯齿型 (Zigzag)' : n === m ? '扶手椅型 (Armchair)' : '手性型 (Chiral)',
    electronic: metallic ? '金属性' : '半导体性',
    thetaDeg: Math.atan2(root3 * m, 2 * n + m) * 180 / Math.PI,
    diameterNm, bandGapEv: metallic ? 0 : Number((0.84 / diameterNm).toFixed(2)),
  }
}

function playableVectors(): ChiralVector[] {
  const vectors: ChiralVector[] = []
  for (let n = 1; n <= maxCircumference; n++) {
    for (let m = 0; m <= n; m++) {
      if (isPlayable(n, m)) vectors.push(describeChiralVector(n, m))
    }
  }
  return vectors
}

export const legalChiralVectors: readonly ChiralVector[] = playableVectors()

export function nanotubeMines(faceCount: number) {
  return {
    light: Math.round(faceCount * 0.13),
    standard: Math.round(faceCount * 0.19),
    hard: Math.round(faceCount * 0.26),
  }
}

export function nanotubeOpening(mesh: TopologyMesh) {
  const radius = Math.hypot(mesh.atoms[0].x, mesh.atoms[0].z)
  // The overview sees the +Z wall from a slight +X offset. Aim at its equator.
  const targetX = radius / Math.sqrt(10), targetZ = 3 * targetX
  let opening = 0, nearest = Infinity
  for (const { id, center, neighbors } of mesh.faces) {
    if (neighbors.length !== 6) continue
    const distance = (center.x - targetX) ** 2 + center.y ** 2 + (center.z - targetZ) ** 2
    if (distance < nearest) {
      opening = id
      nearest = distance
    }
  }
  return opening
}

// Project in integer thirds of the graphene basis. Translation by Ch adds
// one full period to u and leaves the axial projection v unchanged.
export class ChiralLattice {
  readonly circumference: number
  readonly period: number
  readonly corners: UV[]
  readonly neighborOffsets: UV[]

  constructor(readonly n: number, readonly m: number) {
    this.circumference = checkedCircumference(n, m)
    this.period = 6 * (n * n + n * m + m * m)
    this.corners = grapheneCorners.map(([p, q]) => this.project(p, q))
    const steps: UV[] = [[3, 0], [0, 3], [-3, 3], [-3, 0], [0, -3], [3, -3]]
    this.neighborOffsets = steps.map(([p, q]) => this.project(p, q))
  }

  private project(p: number, q: number): UV {
    return [(2 * this.n + this.m) * p + (this.n + 2 * this.m) * q, this.n * q - this.m * p]
  }

  wrap(u: number) { return ((u % this.period) + this.period) % this.period }
  key(u: number, v: number) { return this.wrap(u) + ',' + v }
  // An axial unit is the distance between two zigzag rows (√3/2 graphene lattice constants).
  height(v: number) { return v / (3 * this.circumference) }

  centers(bottom: number, top: number): UV[] {
    const dp = (this.n + 2 * this.m) / (2 * this.circumference)
    const dq = (2 * this.n + this.m) / (2 * this.circumference)
    const result: UV[] = []
    // Only scan the bounding box of the current strip, independent of its absolute height.
    for (let p = Math.floor(-top * dp); p <= Math.ceil(this.n - bottom * dp); p++) {
      for (let q = Math.floor(bottom * dq); q <= Math.ceil(this.m + top * dq); q++) {
        const [u, v] = this.project(3 * p, 3 * q), h = this.height(v)
        if (u >= 0 && u < this.period && h >= bottom && h < top) result.push([u, v])
      }
    }
    return result.sort(([u, v], [w, t]) => v - t || this.wrap(-u) - this.wrap(-w))
  }

  mesh(centers: UV[], radius: number, heightScale: number, withDevelopment = false): TopologyMesh {
    const middleY = (this.height(centers[0][1]) + this.height(centers.at(-1)![1])) * heightScale / 2
    let lowerRim = -Infinity, upperRim = Infinity
    const mesh = hexMesh({
      id: 'nanotube', surface: 'cylinder', doubleSided: false, innerCoreRadius: radius * 0.91,
    }, centers, this.corners, (u, v) => {
      const theta = tau * this.wrap(u) / this.period
      return { x: radius * Math.cos(theta), y: this.height(v) * heightScale, z: -radius * Math.sin(theta) }
    }, (a, b) => {
      if ((a.y + b.y) / 2 < middleY) lowerRim = Math.max(lowerRim, a.y, b.y)
      else upperRim = Math.min(upperRim, a.y, b.y)
    }, (u, v) => this.key(u, v))
    mesh.meta.innerCoreHeight = (upperRim - lowerRim) * 0.98
    mesh.meta.innerCoreCenterY = (lowerRim + upperRim) / 2
    if (withDevelopment) {
      developHexMesh(mesh, centers, this.corners,
        (u, v) => [this.circumference * u / this.period, cellArea * this.height(v)], this.circumference, radius)
    }
    return checkedEmbedding(mesh)
  }
}

function rollNanotube(n: number, m: number, display?: { radius: number; halfHeight: number }): TopologyMesh {
  const lattice = new ChiralLattice(n, m), circumference = lattice.circumference
  const halfHeight = Math.max(4.2, targetFaces * cellArea / circumference) / 2
  const limit = (halfHeight + 1e-7) / cellArea
  const centers = lattice.centers(-limit, limit)
  const outerHeight = lattice.height(Math.max(...centers.map(([, v]) => Math.abs(v)))
    + Math.max(...lattice.corners.map(([, v]) => Math.abs(v))))
  const rawRadius = circumference / tau
  const scale = 0.95 / Math.max(rawRadius, outerHeight * cellArea)
  return lattice.mesh(centers, display?.radius ?? rawRadius * scale,
    display ? display.halfHeight / outerHeight : scale * cellArea, true)
}

export function createNanotube(n: number, m: number) {
  return rollNanotube(n, m)
}

export function createPresetNanotube(...indices: [] | [n: number, m: number]) {
  // The original no-argument registry entry promised these display dimensions to its callers.
  if (indices.length === 0) return rollNanotube(12, 0, { radius: 0.62, halfHeight: 0.81 })
  return createNanotube(...indices)
}
