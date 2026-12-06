import type { TopologyMesh, Vec3 } from './fullerene'
import { assertPlayableEmbedding } from './geometryCheck'
import { Mulberry32 } from './prng'
import { add, cross, dot, ringMesh, scale, sub, unit, vec } from './ringMesh'

const bondKey = (u: number, v: number) => u < v ? `${u}:${v}` : `${v}:${u}`
const length = (p: Vec3) => Math.hypot(p.x, p.y, p.z)
const mix = (a: Vec3, b: Vec3, t: number) => add(scale(a, 1 - t), scale(b, t))
const midpoint = (a: Vec3, b: Vec3) => mix(a, b, .5)
const torusMajor = .78

interface Bond { u: number; v: number; faces: number[] }
interface Network {
  rings: number[][]
  bonds: Map<string, Bond>
  neighbors: number[][]
  incident: number[][]
}

function indexNetwork(mesh: TopologyMesh): Network | undefined {
  const ids = new Map(mesh.atoms.map((p, i) => [p, i]))
  const bonds = new Map<string, Bond>(), rings: number[][] = []
  const incident = mesh.atoms.map(() => [] as number[]), neighbors = mesh.atoms.map(() => [] as number[])
  if (ids.size !== mesh.atoms.length) return
  for (const [id, face] of mesh.faces.entries()) {
    const ring = face.vertices.map(p => ids.get(p) ?? -1)
    if (face.id !== id || ring.length < 3 || ring.includes(-1) || new Set(ring).size !== ring.length) return
    rings.push(ring)
    for (const [i, u] of ring.entries()) {
      incident[u].push(id)
      const v = ring[(i + 1) % ring.length], key = bondKey(u, v), bond = bonds.get(key)
      if (bond) {
        if (bond.faces.length === 2) return
        bond.faces.push(id)
      } else {
        bonds.set(key, { u, v, faces: [id] })
        neighbors[u].push(v)
        neighbors[v].push(u)
      }
    }
  }
  const listed = new Set(mesh.edges.map(([u, v]) => bondKey(ids.get(u) ?? -1, ids.get(v) ?? -1)))
  if (listed.size !== mesh.edges.length || listed.size !== bonds.size) return
  const dualEdges = new Set<string>()
  for (const key of listed) {
    const bond = bonds.get(key)
    if (!bond) return
    if (bond.faces.length === 2) {
      const pair = bondKey(bond.faces[0], bond.faces[1])
      if (dualEdges.has(pair)) return
      dualEdges.add(pair)
    }
  }
  for (const [i, adjacent] of neighbors.entries()) {
    const degree = adjacent.length, faces = incident[i].length
    // Interior carbon has three bonds and three rings. An open rim has two
    // or three bonds and one fewer incident ring than bonds.
    if (!(degree === 3 && faces === 3) && !((degree === 2 || degree === 3) && faces === degree - 1)) return
  }
  return { bonds, rings, neighbors, incident }
}

interface Rotation {
  u: number; v: number; a: number; b: number; c: number; d: number
  faces: [number, number, number, number]
}

// Read either winding in place. This also works on a Möbius strip's seam.
function otherCorner(ring: number[], vertex: number, neighbor: number) {
  const i = ring.indexOf(vertex), prev = ring[(i + ring.length - 1) % ring.length], next = ring[(i + 1) % ring.length]
  return prev === neighbor ? next : prev
}

function rotations(graph: Network): Rotation[] {
  const moves: Rotation[] = []
  const { rings, incident, bonds } = graph
  for (const { u, v, faces } of bonds.values()) {
    if (faces.length !== 2 || incident[u].length !== 3 || incident[v].length !== 3) continue
    const [f1, f2] = faces
    const f3 = incident[u].find(id => id !== f1 && id !== f2)!, f4 = incident[v].find(id => id !== f1 && id !== f2)!
    if (f3 === f4 || rings[f1].length < 5 || rings[f2].length < 5 || rings[f3].length > 8 || rings[f4].length > 8) continue
    // F3 and F4 will acquire the central bond; an existing common bond
    // would give the same pair of playable cells two shared edges.
    if (rings[f3].some((p, i, ring) => bonds.get(bondKey(p, ring[(i + 1) % ring.length]))!.faces.includes(f4))) continue
    const a = otherCorner(rings[f1], u, v), d = otherCorner(rings[f1], v, u)
    const b = otherCorner(rings[f2], u, v), c = otherCorner(rings[f2], v, u)
    if (new Set([u, v, a, b, c, d]).size !== 6 || bonds.has(bondKey(u, d)) || bonds.has(bondKey(v, b))) continue
    moves.push({ u, v, a, b, c, d, faces: [f1, f2, f3, f4] })
  }
  return moves
}

function insertBetween(ring: number[], a: number, b: number, vertex: number) {
  const i = ring.findIndex((p, k) => {
    const q = ring[(k + 1) % ring.length]
    return (p === a && q === b) || (p === b && q === a)
  })
  if (i < 0) throw new Error('旋转碳键与第三个环的环序不一致')
  return [...ring.slice(0, i + 1), vertex, ...ring.slice(i + 1)]
}

function rewiredRings(graph: Network, move: Rotation) {
  const rings = graph.rings.slice(), { u, v, b, d, faces: [f1, f2, f3, f4] } = move
  // a-u-v-d → a-u-d, c-v-u-b → c-v-b, b-u-a → b-v-u-a, d-v-c → d-u-v-c.
  rings[f1] = rings[f1].filter(p => p !== v)
  rings[f2] = rings[f2].filter(p => p !== u)
  rings[f3] = insertBetween(rings[f3], b, u, v)
  rings[f4] = insertBetween(rings[f4], d, v, u)
  return rings
}

function surfaceConstraint(mesh: TopologyMesh) {
  const { surface } = mesh.meta
  if (surface === 'sphere') return (p: Vec3, original: Vec3) => mix(p, scale(unit(p), length(original)), .25)
  if (surface === 'cylinder') return (p: Vec3, original: Vec3) => {
    const ratio = Math.hypot(original.x, original.z) / Math.hypot(p.x, p.z)
    return vec(p.x * ratio, p.y, p.z * ratio)
  }
  if (surface === 'torus') {
    return (p: Vec3, original: Vec3) => {
      const rho = Math.hypot(p.x, p.z), center = vec(torusMajor * p.x / rho, 0, torusMajor * p.z / rho)
      const minor = Math.hypot(Math.hypot(original.x, original.z) - torusMajor, original.y)
      return add(center, scale(unit(sub(p, center)), minor))
    }
  }
  return (p: Vec3) => p
}

function relaxedAtoms(mesh: TopologyMesh, graph: Network, move: Rotation) {
  const { u, v, a, b, c, d, faces: [f1] } = move
  const original = mesh.atoms, atoms = original.slice(), center = midpoint(original[u], original[v])
  atoms[u] = mix(center, midpoint(original[a], original[d]), .55)
  atoms[v] = mix(center, midpoint(original[b], original[c]), .55)
  if (mesh.meta.surface === 'plane' || mesh.meta.surface === 'cone') {
    const ripple = scale(mesh.faces[f1].normal, .07)
    atoms[u] = add(atoms[u], ripple)
    atoms[v] = sub(atoms[v], ripple)
  }

  // Relax two shells. Bonds crossing out of the patch pull against fixed
  // coordinates, and boundary atoms stay anchored along the original rim.
  const shell = new Set([u, v, a, b, c, d])
  for (const p of [a, b, c, d]) for (const q of graph.neighbors[p]) shell.add(q)
  const active = [...shell].filter(i => graph.incident[i].length === 3)
  const adjacent = graph.neighbors.slice()
  adjacent[u] = [a, d, v]; adjacent[v] = [b, c, u]
  adjacent[d] = adjacent[d].map(p => p === v ? u : p)
  adjacent[b] = adjacent[b].map(p => p === u ? v : p)
  const rest = (p: number, q: number) => length(sub(original[p], original[q]))
  const localLengths = [rest(u, a), rest(u, b), rest(u, v), rest(v, c), rest(v, d)].sort((x, y) => x - y)
  const springs = active.map(i => adjacent[i].map(j => ({ j,
    rest: i === u || i === v || j === u || j === v ? localLengths[2] : rest(i, j),
  })))
  const anchors = atoms.slice(), project = surfaceConstraint(mesh)
  for (let pass = 0; pass < 16; pass++) {
    const next = active.map((i, k) => {
      let force = scale(sub(anchors[i], atoms[i]), .24)
      for (const spring of springs[k]) {
        const delta = sub(atoms[spring.j], atoms[i]), dist = length(delta)
        if (dist > 0) force = add(force, scale(delta, (dist - spring.rest) / dist))
      }
      return project(add(atoms[i], scale(force, .21)), original[i])
    })
    active.forEach((i, k) => { atoms[i] = next[k] })
  }
  return atoms
}

function clearInnerCore(mesh: TopologyMesh) {
  const { surface } = mesh.meta
  if (surface !== 'sphere' && surface !== 'cylinder' && surface !== 'torus') return
  let clearance = Infinity
  for (const { center, vertices } of mesh.faces) {
    if (surface === 'sphere') {
      for (const [i, p] of vertices.entries()) {
        const q = vertices[(i + 1) % vertices.length]
        const n = unit(cross(sub(p, center), sub(q, center)))
        clearance = Math.min(clearance, Math.abs(dot(n, center)))
      }
    } else if (surface === 'cylinder') {
      const radial = unit(vec(center.x, 0, center.z))
      for (const p of vertices) clearance = Math.min(clearance, dot(p, radial))
    } else {
      const rho = Math.hypot(center.x, center.z), h = rho - torusMajor, minor = Math.hypot(h, center.y)
      const nx = h / minor, ny = center.y / minor
      // Support the meridional cross-section in direction (nx, ny). On an
      // outer face rho >= its projection along the face azimuth. On an
      // inner face convexity gives rho <= the interpolated vertex radii.
      // In both cases the minimum vertex support bounds the entire fan.
      const support = Math.min(...vertices.map(p => {
        const radius = nx >= 0 ? (center.x * p.x + center.z * p.z) / rho : Math.hypot(p.x, p.z)
        return nx * (radius - torusMajor) + ny * p.y
      }))
      const panelSize = .96 * length(sub(vertices[0], center))
      const recession = .036 + .55 * .025 + panelSize * .014 + .0011
      // The core's 96 azimuthal segments follow chords of the major circle.
      const sagitta = torusMajor * (1 - Math.cos(Math.PI / 96))
      clearance = Math.min(clearance, support - recession - sagitta)
    }
  }
  // The playable panels have .041-deep walls. Leave their full stroke in
  // front of the black core, even where the rotated polygon bows inward.
  const radius = surface === 'torus' ? clearance : clearance - .054
  const initial = mesh.meta.innerCoreRadius ?? (surface === 'torus' ? .254 : .915)
  mesh.meta.innerCoreRadius = Math.max(0, Math.min(initial, radius))
}

function* rotatedMeshes(mesh: TopologyMesh, graph: Network, move: Rotation): Generator<TopologyMesh> {
  const [f1, f2, f3, f4] = move.faces
  const other: Rotation = { ...move, a: move.b, b: move.a, c: move.d, d: move.c, faces: [f2, f1, f3, f4] }
  for (const hand of [move, other]) {
    try {
      const candidate = ringMesh(mesh.meta, relaxedAtoms(mesh, graph, hand), rewiredRings(graph, hand), p => ({ ...p }))
      assertPlayableEmbedding(candidate)
      clearInnerCore(candidate)
      candidate.meta.stoneWalesSteps = (mesh.meta.stoneWalesSteps ?? 0) + 1
      yield candidate
    } catch {
      // The rings, coordinates and metadata in this trial are isolated.
      // Retry the opposite handedness and then the next eligible bond.
    }
  }
}

export function supportsStoneWales(mesh: TopologyMesh): boolean {
  const graph = indexNetwork(mesh)
  return !!graph && rotations(graph).some(move => !rotatedMeshes(mesh, graph, move).next().done)
}

function randomSource(source: number | string | (() => number)) {
  if (typeof source === 'function') return source
  if (typeof source === 'number') return Mulberry32(source)
  let hash = 2166136261
  for (let i = 0; i < source.length; i++) hash = Math.imul(hash ^ source.charCodeAt(i), 16777619)
  return Mulberry32(hash)
}

function changedDualEdges(prior: Set<string>, [f1, f2, f3, f4]: Rotation['faces']) {
  // Exactly one playable adjacency leaves and one enters on each rotation.
  // Their symmetric difference from the input graph identifies the board.
  const changed = new Set(prior)
  for (const edge of [bondKey(f1, f2), bondKey(f3, f4)]) {
    if (!changed.delete(edge)) changed.add(edge)
  }
  return changed
}

interface Walk {
  mesh: TopologyMesh
  changed: Set<string>
  seen: Set<string>
  usedBonds: Set<string>
  usedFaces: Set<number>
}

function* nextRotations(walk: Walk, random: () => number): Generator<Walk> {
  const graph = indexNetwork(walk.mesh)
  if (!graph) throw new Error('Stone–Wales 需要内部碳原子三配位的有限网格')
  const choices = rotations(graph)
    .map(move => ({ move, hex: move.faces.every(f => graph.rings[f].length === 6),
      reused: walk.usedBonds.has(bondKey(move.u, move.v)), overlap: move.faces.filter(f => walk.usedFaces.has(f)).length,
      draw: random() }))
    .sort((x, y) => Number(y.hex) - Number(x.hex) || Number(x.reused) - Number(y.reused)
      || x.overlap - y.overlap || x.draw - y.draw)
  for (const { move } of choices) {
    const changed = changedDualEdges(walk.changed, move.faces), key = [...changed].sort().join('/')
    if (walk.seen.has(key)) continue
    for (const mesh of rotatedMeshes(walk.mesh, graph, move)) {
      yield { mesh, changed, seen: new Set([...walk.seen, key]),
        usedBonds: new Set([...walk.usedBonds, bondKey(move.u, move.v)]), usedFaces: new Set([...walk.usedFaces, ...move.faces]) }
    }
  }
}

const offeredSteps = 5, maxLookaheadFaces = 24

function exhausted(step: number, requested: number) {
  return new Error(`Stone–Wales 第 ${step}/${requested} 次旋转找不到通过几何检验的合法碳键`)
}

function longestOfferedPath(start: Walk, random: () => number) {
  const path: Walk[] = []
  let best: Walk[] = []
  function visit(current: Walk): boolean {
    if (path.length > best.length) best = path.slice()
    if (path.length === offeredSteps) return true
    for (const next of nextRotations(current, random)) {
      path.push(next)
      if (visit(next)) return true
      path.pop()
    }
    return false
  }
  visit(start)
  return best
}

/** Apply an exact seeded prefix. An exhausted or invalid input leaves the source mesh untouched. */
export function applyStoneWales(mesh: TopologyMesh, steps: number, rngOrSeed: number | string | (() => number) = 0): TopologyMesh {
  if (!Number.isSafeInteger(steps) || steps < 0) throw new RangeError('Stone–Wales 旋转次数须为非负整数')
  if (steps === 0) { assertPlayableEmbedding(mesh); return mesh }
  const random = randomSource(rngOrSeed)
  let current: Walk = { mesh, changed: new Set(), seen: new Set(['']), usedBonds: new Set(), usedFaces: new Set() }
  let taken = 0
  // On small cages a first legal bond can end a walk prematurely. All menu
  // counts consult the same five-step tree so even +1 selects a viable prefix.
  // Large boards keep the linear, one-accepted-candidate-per-step traversal.
  if (mesh.faces.length <= maxLookaheadFaces) {
    const path = longestOfferedPath(current, random)
    if (steps <= path.length) return path[steps - 1].mesh
    taken = path.length
    if (taken < offeredSteps) throw exhausted(taken + 1, steps)
    current = path[taken - 1]
  }
  while (taken < steps) {
    const next = nextRotations(current, random).next()
    if (next.done) throw exhausted(taken + 1, steps)
    current = next.value
    taken++
  }
  return current.mesh
}
