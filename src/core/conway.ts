import { subdivideIcosahedron, type TopologyMesh, type Vec3 } from './fullerene'
import { assertPlayableEmbedding } from './geometryCheck'
import { add, cross, dot, ringMesh, scale, sub, unit, vec } from './ringMesh'

const seeds = ['T', 'C', 'O', 'D', 'I'] as const
const operators = ['d', 't', 'c', 'k', 'a'] as const
type Seed = typeof seeds[number]
type Operator = typeof operators[number]
interface Polyhedron { vertices: Vec3[]; faces: number[][] }
interface Census { vertices: number; faces: number; maxRing: number; maxDegree: number }

const seedCensus: Record<Seed, Census> = {
  T: { vertices: 4, faces: 4, maxRing: 3, maxDegree: 3 },
  C: { vertices: 8, faces: 6, maxRing: 4, maxDegree: 3 },
  O: { vertices: 6, faces: 8, maxRing: 3, maxDegree: 4 },
  D: { vertices: 20, faces: 12, maxRing: 5, maxDegree: 3 },
  I: { vertices: 12, faces: 20, maxRing: 3, maxDegree: 5 },
}
const minFaces = 8, maxFaces = 200, maxRingSize = 12

function after(op: Operator, { vertices: v, faces: f, maxRing: n, maxDegree: q }: Census): Census {
  const e = v + f - 2
  switch (op) {
    case 'd': return { vertices: f, faces: v, maxRing: q, maxDegree: n }
    case 't': return { vertices: 2 * e, faces: v + f, maxRing: Math.max(q, 2 * n), maxDegree: 3 }
    case 'c': return { vertices: v + 2 * e, faces: f + e, maxRing: Math.max(n, 6), maxDegree: q }
    case 'k': return { vertices: v + f, faces: 2 * e, maxRing: 3, maxDegree: Math.max(n, 2 * q) }
    case 'a': return { vertices: e, faces: v + f, maxRing: Math.max(q, n), maxDegree: 4 }
  }
}

function plan(recipe: string) {
  if (!/^[dtcka]*[TCODI]$/.test(recipe)) {
    throw new Error('配方应使用 d、t、c、k、a，并以基底 T、C、O、D 或 I 结尾。')
  }
  const seed = recipe.at(-1) as Seed, steps: Operator[] = []
  let census = seedCensus[seed]
  for (let i = recipe.length - 2; i >= 0; i--) {
    const op = recipe[i] as Operator
    census = after(op, census)
    if (census.faces > maxFaces) throw new Error(`步骤 ${op} 将产生 ${census.faces} 个环，超过 ${maxFaces} 环上限。`)
    // Duality is an involution. Check the intervening size before cancelling.
    if (op === 'd' && steps.at(-1) === 'd') steps.pop()
    else steps.push(op)
  }
  if (census.maxRing > maxRingSize) {
    throw new Error(`该配方含 ${census.maxRing} 元环，支持的环大小为 3 至 ${maxRingSize}。`)
  }
  return { seed, steps, census }
}

interface HalfEdge {
  from: number
  to: number
  face: number
  edge: number
  next: number
  prev: number
  twin: number
}

// Each half-edge also identifies one (face, vertex) corner. Crossing the twin
// of its predecessor walks the vertex star in outward winding order.
function incidence(poly: Polyhedron) {
  const half: HalfEdge[] = [], edges: number[] = []
  const pending = new Map<number, number>(), count = poly.vertices.length
  const first = poly.vertices.map(() => -1)
  const faces = poly.faces.map((ring, face) => {
    const offset = half.length
    return ring.map((from, i) => {
      const j = (i + 1) % ring.length, to = ring[j], id = half.length
      const twin = pending.get(to * count + from)
      const edge = twin === undefined ? edges.push(id) - 1 : half[twin].edge
      if (twin === undefined) pending.set(from * count + to, id)
      else {
        pending.delete(to * count + from)
        half[twin].twin = id
      }
      half.push({ from, to, face, edge, next: offset + j, prev: offset + (i + ring.length - 1) % ring.length, twin: twin ?? -1 })
      first[from] = id
      return id
    })
  })
  if (pending.size) throw new Error('康威网格中出现未配对的有向边。')
  const stars = first.map(start => {
    const cycle: number[] = []
    let id = start
    do {
      cycle.push(id)
      id = half[half[id].prev].twin
    } while (id !== start)
    return cycle
  })
  return { half, edges, faces, stars }
}

function faceCenters(poly: Polyhedron) {
  return poly.faces.map(ring => unit(ring.reduce((sum, v) => add(sum, poly.vertices[v]), vec(0, 0, 0))))
}

function operate(poly: Polyhedron, op: Operator): Polyhedron {
  const { vertices } = poly
  if (op === 'k') {
    const centers = faceCenters(poly)
    return {
      vertices: [...vertices, ...centers],
      faces: poly.faces.flatMap((ring, f) =>
        ring.map((a, i) => [a, ring[(i + 1) % ring.length], vertices.length + f])),
    }
  }
  const { half, edges, faces, stars } = incidence(poly)
  switch (op) {
    case 'd': return { vertices: faceCenters(poly), faces: stars.map(star => star.map(h => half[h].face)) }
    case 'a': return {
      vertices: edges.map(h => unit(add(vertices[half[h].from], vertices[half[h].to]))),
      faces: [...faces, ...stars].map(ring => ring.map(h => half[h].edge)),
    }
    case 't': return {
      vertices: half.map(({ from, to }) => unit(add(scale(vertices[from], 2), vertices[to]))),
      faces: [...faces.map(ring => ring.flatMap(h => [h, half[h].twin])), ...stars],
    }
    case 'c': {
      const centers = faceCenters(poly), offset = vertices.length
      // Insets retain each old face. The two corners on each side of an old
      // edge and the two original endpoints make the new hexagon around it.
      const inset = faces.map(ring => {
        const chord = 2 * Math.sin(Math.PI / ring.length)
        return chord / (1 + chord)
      })
      const corners = half.map(({ from, face }) =>
        unit(add(scale(vertices[from], 1 - inset[face]), scale(centers[face], inset[face]))))
      const hexagons = edges.map(h => {
        const { from, to, next, twin } = half[h]
        return [from, offset + half[twin].next, offset + twin, to, offset + next, offset + h]
      })
      return { vertices: [...vertices, ...corners], faces: [...faces.map(ring => ring.map(h => offset + h)), ...hexagons] }
    }
  }
}

function platonic(seed: Seed): Polyhedron {
  if (seed === 'T') return {
    vertices: [vec(1, 1, 1), vec(1, -1, -1), vec(-1, 1, -1), vec(-1, -1, 1)].map(unit),
    faces: [[0, 1, 2], [0, 3, 1], [0, 2, 3], [1, 3, 2]],
  }
  if (seed === 'I' || seed === 'D') {
    const { vertices, triangles } = subdivideIcosahedron(1)
    const ico = { vertices, faces: triangles }
    return seed === 'I' ? ico : operate(ico, 'd')
  }
  const oct = {
    vertices: [vec(0, 0, 1), vec(0, 0, -1), vec(1, 0, 0), vec(0, 1, 0), vec(-1, 0, 0), vec(0, -1, 0)],
    faces: [0, 1, 2, 3].flatMap(i => [[0, 2 + i, 2 + (i + 1) % 4], [1, 2 + (i + 1) % 4, 2 + i]]),
  }
  return seed === 'O' ? oct : operate(oct, 'd')
}

function relax(poly: Polyhedron) {
  const { half, stars, edges } = incidence(poly)
  const neighbors = stars.map(star => star.map(h => half[h].to))
  const maxDegree = Math.max(...stars.map(star => star.length))
  const restFraction = 0.9 * (3 / maxDegree) ** 2
  let positions = poly.vertices
  // Blend edge-length equalization with a pull toward the neighbors' mean.
  // In a high-valence star the angular gaps are smaller. A shorter common
  // spring length lets those narrow triangles open without folding over.
  for (let pass = 0; pass < 25; pass++) {
    const target = edges.reduce((sum, h) => {
      const d = sub(positions[half[h].to], positions[half[h].from])
      return sum + Math.hypot(d.x, d.y, d.z)
    }, 0) / edges.length
    positions = positions.map((p, i) => {
      const adjacent = neighbors[i]
      const force = adjacent.reduce((sum, j) => {
        const d = sub(positions[j], p)
        return add(sum, scale(d, 1 - restFraction * target / Math.hypot(d.x, d.y, d.z)))
      }, vec(0, 0, 0))
      const tangent = sub(force, scale(p, dot(force, p)))
      return unit(add(p, scale(tangent, 0.5 / adjacent.length)))
    })
  }
  return positions
}

function build({ seed, steps }: ReturnType<typeof plan>): TopologyMesh {
  let poly = platonic(seed)
  for (const op of steps) poly = operate(poly, op)
  const mesh = ringMesh({ id: 'conway', surface: 'sphere', doubleSided: false }, relax(poly), poly.faces, p => p)
  try {
    assertPlayableEmbedding(mesh)
  } catch (cause) {
    throw new Error('该配方的球面嵌入未通过几何检查，请更换算子。', { cause })
  }
  // A nonplanar ring has a different supporting plane for each panel triangle.
  let clearance = Infinity
  for (const { vertices, center } of mesh.faces) {
    for (const [i, p] of vertices.entries()) {
      const q = vertices[(i + 1) % vertices.length]
      const normal = unit(cross(sub(p, center), sub(q, center)))
      clearance = Math.min(clearance, Math.abs(dot(normal, center)))
    }
  }
  mesh.meta.innerCoreRadius = Math.max(0, clearance - 0.053)
  return mesh
}

export function previewConwayRecipe(recipe: string): { mesh: TopologyMesh; playable: boolean } {
  const result = plan(recipe)
  return { mesh: build(result), playable: result.census.faces >= minFaces }
}

export function generateConway(recipe: string): TopologyMesh {
  const result = plan(recipe)
  if (result.census.faces < minFaces) {
    throw new Error(`当前配方有 ${result.census.faces} 个环，开局至少需要 ${minFaces} 个环。`)
  }
  return build(result)
}

export const CONWAY_CLASSICS = ['tT', 'tC', 'tO', 'taC', 'tcT', 'cD', 'ctC', 'tcO'] as const

// Enumerate the bounded random grammar once so selection never needs to retry.
// Every possible draw is covered by the exhaustive geometry and valence test.
function randomRecipes() {
  const recipes: string[] = []
  function extend(recipe: string, census: Census, remaining: number) {
    for (const op of operators) {
      const next = after(op, census)
      if (next.faces > maxFaces) continue
      const word = op + recipe
      if ((op === 't' || op === 'c') && next.maxDegree === 3 &&
          next.faces >= minFaces && next.maxRing <= maxRingSize) recipes.push(word)
      if (remaining > 1) extend(word, next, remaining - 1)
    }
  }
  for (const seed of seeds) extend(seed, seedCensus[seed], 3)
  return Object.freeze(recipes)
}

export const CONWAY_RANDOM_RECIPES = randomRecipes()

export function randomConwayRecipe(rng: () => number): string {
  return CONWAY_RANDOM_RECIPES[Math.floor(rng() * CONWAY_RANDOM_RECIPES.length)]
}
