import { describe, expect, it } from 'vitest'
import { Board } from '../src/core/board'
import { EndlessGraphene, grapheneDensity, grapheneMine, grapheneNeighbors } from '../src/core/endlessGraphene'
import { generateFullerene, subdivideIcosahedron, type TopologyMesh, type Vec3 } from '../src/core/fullerene'
import { Minesweeper, type CellView, type Graph } from '../src/core/game'
import { generateMines } from '../src/core/generator'
import { createNanotube, describeChiralVector, legalChiralVectors, nanotubeMines, nanotubeOpening } from '../src/core/nanotube'
import { Mulberry32 } from '../src/core/prng'
import { computeRiskMap, findHint, solveBoard, solveGame } from '../src/core/solver'
import { atlasSpecimen, conwayBoardParameters, topologyPresets, type ModelId } from '../src/core/topologies'
import { ATLAS_CATALOG } from '../src/core/atlas'
import { CONWAY_CLASSICS, CONWAY_RANDOM_RECIPES, generateConway, previewConwayRecipe, randomConwayRecipe } from '../src/core/conway'
import { assertPlayableEmbedding, checkedEmbedding } from '../src/core/geometryCheck'
import { ringMesh, vec } from '../src/core/ringMesh'
import { applyStoneWales, supportsStoneWales } from '../src/core/stoneWales'
import { RandomAtlasTour } from '../src/core/atlasRandom'

const key = (p: Vec3) => [p.x, p.y, p.z].map(v => Math.round(v * 1e9)).join(',')
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z
function winding(a: Vec3, b: Vec3, c: Vec3, n: Vec3) {
  const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z
  const vx = c.x - a.x, vy = c.y - a.y, vz = c.z - a.z
  return (uy * vz - uz * vy) * n.x + (uz * vx - ux * vz) * n.y + (ux * vy - uy * vx) * n.z
}
const edgeKey = (a: number, b: number) => [Math.min(a, b), Math.max(a, b)].join(':')

const sheets = [
  { id: 'graphene', v: 150, e: 210, f: 61, chi: 1, boundary: 54, rims: 1, surface: 'plane', doubleSided: true },
  { id: 'nanotube', v: 192, e: 276, f: 84, chi: 0, boundary: 48, rims: 2, surface: 'cylinder', doubleSided: false },
  { id: 'mobius', v: 216, e: 300, f: 84, chi: 0, boundary: 96, rims: 1, surface: 'mobius', doubleSided: true },
] as const

describe('Stage 2E board controls', () => {
  it('flags every remaining mine on victory, including when the opening wins the board', () => {
    const board = new Board([[1], [0, 2], [1], []], 2, () => new Set([2, 3]))
    board.toggleFlag(3)
    board.flagVictoryMines()
    expect(board.remainingMines).toBe(1)
    board.reveal(0)
    expect(board.status).toBe('won')
    board.flagVictoryMines()
    board.flagVictoryMines()
    expect(board.remainingMines).toBe(0)
    expect(board.cells.map(cell => cell.state)).toEqual(['revealed', 'revealed', 'flagged', 'flagged'])
  })

  it('draws every finite family once per tour and changes model across tour boundaries', () => {
    const tour = new RandomAtlasTour(Mulberry32(27))
    let current: ModelId = 'c60'
    for (let round = 0; round < 3; round++) {
      const ids = []
      for (let i = 0; i < 16; i++) {
        const next = tour.draw(current)
        expect(next).not.toBe(current)
        ids.push(next)
        current = next
      }
      expect(new Set(ids)).toEqual(new Set([...Object.keys(topologyPresets), 'conway']))
    }
  })
})

describe('endless graphene', () => {
  const offsets = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]]
  const coords = (key: string) => key.split(',').map(Number)
  const neighbors = (q: number, r: number) => offsets.map(([a, b]) => `${q + a},${r + b}`)
  const mined = (seed: number, key: string) => {
    const [q, r] = coords(key)
    return grapheneMine(seed, q, r)
  }

  function isolatedClue() {
    const seed = 19, board = new EndlessGraphene(seed)
    board.reveal(board.opening)
    for (let q = 200; q < 500; q++) {
      const key = `${q},-9`, near = neighbors(q, -9)
      const mines = near.filter(k => mined(seed, k))
      if (!mined(seed, key) && mines.length === 2) {
        board.reveal(key)
        return { board, key, near, mines, safe: near.filter(k => !mines.includes(k)) }
      }
    }
    throw new Error('missing isolated clue')
  }

  it('reproduces the seeded layout independent of order, including coordinates beyond 32 bits', () => {
    const strip = (seed: number, start: number) => Array.from({ length: 128 }, (_, i) => grapheneMine(seed, start + i, -900))
    const original = strip(42, -300)
    expect(original).toContain(true)
    expect(original).toContain(false)
    expect(strip(43, -300)).not.toEqual(original)
    expect(strip(42, 2 ** 32 - 300)).not.toEqual(original)
    expect(Array.from({ length: 128 }, (_, i) => grapheneMine(42, -173 - i, -900)).reverse()).toEqual(original)
  })

  it('opens only at the protected origin with six safe neighbors for every seed', () => {
    for (const seed of [0, 1, 11, 260, 0xffffffff]) {
      const board = new EndlessGraphene(seed)
      expect(board.toggleFlag(board.opening)).toBe(false)
      expect(board.reveal('1,0')).toBe(false)
      expect(board.nearestFrontier('17,-4')).toBe(board.opening)
      expect(board.reveal(board.opening)).toBe(true)
      expect(board.view(board.opening)).toEqual({ state: 'revealed', clue: 0 })
      for (const key of neighbors(0, 0)) expect(board.view(key).state).toBe('revealed')
    }
  })

  it('steps the per-coordinate density at hexagonal distance multiples of twelve and caps it', () => {
    for (const [d, expected] of [[0, 0.15], [11, 0.15], [12, 0.16], [60, 0.20], [72, 0.21], [99999, 0.21]]) {
      expect(grapheneDensity(d)).toBeCloseTo(expected)
    }
  })

  it('keeps six symmetric neighbors across negative chunk corners and allocates nothing on a viewport pan', () => {
    const board = new EndlessGraphene(2)
    for (const key of ['-80000,-80000', '-80001,-79999', '80007,-80008']) {
      const [q, r] = coords(key)
      expect(new Set(grapheneNeighbors(key))).toEqual(new Set(neighbors(q, r)))
      for (const next of grapheneNeighbors(key)) expect(grapheneNeighbors(next)).toContain(key)
      expect(board.view(key)).toEqual({ state: 'hidden' })
    }
    for (let i = 1; i <= 1500; i++) board.view(`${-i * 8},${i * 16}`)
    expect(board.chunkCount).toBe(0)
    expect(board.toggleFlag('-80001,-79999')).toBe(true)
    expect(board.chunkCount).toBe(1)
    expect(board.view('-80001,-79999').state).toBe('flagged')
    expect(board.view('-79993,-79999').state).toBe('hidden')
    board.toggleFlag('-80001,-79999')
    expect(board.chunkCount).toBe(0)
  })

  it('caps a connected zero expansion at 320 and keeps its cut edge playable', () => {
    const capped = new EndlessGraphene(0)
    capped.reveal(capped.opening)
    expect(capped.revealedCount).toBe(320)
    const { keys, graph, cells } = capped.extractLocalSubgraph()
    const openZero = cells.findIndex((c, i) => c.state === 'revealed' && c.clue === 0 &&
      graph[i].some(j => cells[j].state === 'hidden'))
    expect(openZero).toBeGreaterThanOrEqual(0)
    expect(capped.reveal(keys[openZero])).toBe(true)
    expect(capped.revealedCount).toBeGreaterThan(320)
    expect(capped.revealedCount).toBeLessThanOrEqual(640)
  })

  it('awards ten points per nearby ring and a bonus for rings revealed far from the origin', () => {
    const board = new EndlessGraphene(19)
    board.reveal(board.opening)
    const before = board.score, count = board.revealedCount
    expect(before).toBeGreaterThanOrEqual(count * 10)
    const { key } = isolatedClue()
    board.reveal(key)
    expect(board.revealedCount).toBe(count + 1)
    expect(board.score - before).toBeGreaterThan(10)
    expect(board.maxDistance).toBe(coords(key)[0])
  })

  it('chords only after the clue has enough flags and deduplicates repeated deductions', () => {
    const { board, key, safe, mines } = isolatedClue()
    expect(board.reveal(key)).toBe(false)
    expect(board.applyDeduction('flag', [...mines, ...mines])).toBe(true)
    expect(board.applyDeduction('flag', mines)).toBe(false)
    expect(board.reveal(key)).toBe(true)
    expect(safe.every(k => board.view(k).state === 'revealed')).toBe(true)
    expect(mines.every(k => board.view(k).state === 'flagged')).toBe(true)
  })

  it('reveals nearby mines and wrong flags when a misflagged chord detonates', () => {
    const { board, key, safe, mines } = isolatedClue()
    board.toggleFlag(mines[0])
    board.toggleFlag(safe[0])
    board.reveal(key)
    expect(board.status).toBe('lost')
    expect(board.explosionKey).toBe(mines[1])
    expect(board.view(mines[1]).state).toBe('exploded')
    expect(board.view(mines[0]).state).toBe('flaggedMine')
    expect(board.view(safe[0]).state).toBe('wrongFlag')
    expect(board.toggleFlag(mines[0])).toBe(false)
    expect(board.reveal(safe[0])).toBe(false)
    expect(board.nearestFrontier(key)).toBeNull()
  })

  it('preserves every hidden and flagged neighbor of every active clue in its public graph', () => {
    const { board, key, mines, near } = isolatedClue()
    board.toggleFlag(mines[0])
    const sub = board.extractLocalSubgraph(), i = sub.keys.indexOf(key)
    expect(new Set(sub.graph[i].map(j => sub.keys[j]))).toEqual(new Set(near))
    expect(sub.cells[sub.keys.indexOf(mines[0])]).toEqual({ state: 'flagged' })
    expect(board.nearestFrontier(key)).toBeTruthy()
    expect(near).toContain(board.nearestFrontier(key))
    for (let j = 0; j < sub.keys.length; j++) {
      expect(sub.cells[j]).toEqual(board.view(sub.keys[j]))
      for (const n of sub.graph[j]) expect(sub.graph[n]).toContain(j)
      if (sub.cells[j].state !== 'revealed') continue
      const [q, r] = coords(sub.keys[j])
      for (const k of neighbors(q, r)) {
        if (board.view(k).state !== 'revealed') expect(sub.graph[j]).toContain(sub.keys.indexOf(k))
      }
    }
  })

  it('keeps overflagged clues visible to conflict detection even when no hidden neighbor remains', () => {
    const { board, near } = isolatedClue()
    board.applyDeduction('flag', near)
    const { graph, cells } = board.extractLocalSubgraph()
    expect(computeRiskMap(graph, cells).hasConflict).toBe(true)
  })

  it('feeds live public frontier deductions and exact risks into the existing solver', () => {
    const board = new EndlessGraphene(19)
    board.reveal(board.opening)
    let steps = 0, checks = 0
    for (; steps < 24; steps++) {
      const { graph, cells, keys } = board.extractLocalSubgraph()
      const risk = computeRiskMap(graph, cells)
      expect(risk.hasConflict).toBe(false)
      for (const [id, p] of risk.cellRisks) {
        if (p !== 0 && p !== 1) continue
        expect(mined(19, keys[id])).toBe(p === 1)
        checks++
      }
      const hint = findHint(graph, cells)
      if (!hint || hint.action === 'guess') break
      const targets = hint.targets.map(i => keys[i])
      expect(targets.every(k => mined(19, k) === (hint.action === 'flag'))).toBe(true)
      expect(board.applyDeduction(hint.action, targets)).toBe(true)
      expect(board.status).toBe('playing')
    }
    expect(steps).toBeGreaterThan(4)
    expect(checks).toBeGreaterThan(0)
  })
})

describe.each(sheets)('$id carbon surface', ({ id, v, e, f, chi, boundary, rims, surface, doubleSided }) => {
  it('counts distinct atoms, bonds and hexagons and satisfies Euler’s formula', () => {
    const { atoms, edges, faces, meta } = topologyPresets[id].create()
    expect([atoms.length, edges.length, faces.length]).toEqual([v, e, f])
    expect(new Set(atoms.map(key)).size).toBe(v)
    expect(atoms.length - edges.length + faces.length).toBe(chi)
    expect(meta).toMatchObject({ id, surface, doubleSided, eulerChi: chi, boundaryEdges: boundary })
    expect(faces.every(face => face.kind === 'hexagon' && new Set(face.vertices).size === 6)).toBe(true)
  })

  it('derives exactly the symmetric neighbors and closed rims of nonzero shared bonds', () => {
    const { atoms, edges, faces } = topologyPresets[id].create()
    const ids = new Map(atoms.map((p, i) => [p, i]))
    const owners = new Map<string, number[]>()
    faces.forEach((face, index) => {
      expect(face.id).toBe(index)
      expect(dot(face.normal, face.normal)).toBeCloseTo(1, 10)
      face.vertices.forEach((a, j) => {
        const b = face.vertices[(j + 1) % 6]
        expect(ids.has(a)).toBe(true)
        expect(winding(face.center, a, b, face.normal)).toBeGreaterThan(0)
        const bond = edgeKey(ids.get(a)!, ids.get(b)!)
        owners.set(bond, [...owners.get(bond) ?? [], index])
      })
    })
    expect(owners.size).toBe(edges.length)
    const neighbors = faces.map(() => [] as number[])
    const rim = new Map<number, number[]>()
    for (const [a, b] of edges) {
      expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeGreaterThan(1e-5)
      const u = ids.get(a)!, w = ids.get(b)!, bond = edgeKey(u, w)
      const incident = owners.get(bond)!
      expect([1, 2]).toContain(incident.length)
      if (incident.length === 2) {
        neighbors[incident[0]].push(incident[1])
        neighbors[incident[1]].push(incident[0])
      } else {
        rim.set(u, [...rim.get(u) ?? [], w])
        rim.set(w, [...rim.get(w) ?? [], u])
      }
      owners.delete(bond)
    }
    expect(owners.size).toBe(0)
    faces.forEach(face => expect([...face.neighbors].sort()).toEqual(neighbors[face.id].sort()))
    expect(rim.size).toBe(boundary)
    for (const linked of rim.values()) expect(linked).toHaveLength(2)
    const unseen = new Set(rim.keys())
    let loops = 0
    for (const start of unseen) {
      loops++
      const stack = [start]
      while (stack.length) {
        const atom = stack.pop()!
        if (unseen.delete(atom)) stack.push(...rim.get(atom)!)
      }
    }
    expect(loops).toBe(rims)
  })

  it.each(['light', 'standard', 'hard'] as const)('verifies and logically solves %s layouts across seeds', level => {
    const preset = topologyPresets[id], first = preset.opening
    const graph = preset.create().faces.map(face => face.neighbors)
    for (const seed of [0, 1, 37, 4095, 0xffffffff]) {
      const { mines, meta } = generateMines(graph, preset.mines[level], first, seed, 'no-guess')
      expect(meta.verifiedNoGuess).toBe(true)
      expect([first, ...graph[first]].every(i => !mines.has(i))).toBe(true)
      expect(solveBoard(graph, mines, first)).toMatchObject({ solved: true, maxTierUsed: meta.maxTierUsed })
    }
  })
})

it('builds the centered radius-four graphene flake in the +Z plane', () => {
  const { atoms, faces } = topologyPresets.graphene.create()
  expect(Math.max(...atoms.map(p => Math.hypot(p.x, p.y)))).toBeCloseTo(1.08, 6)
  expect(atoms.every(p => p.z === 0)).toBe(true)
  expect(faces.every(f => f.normal.z === 1)).toBe(true)
  expect([3, 4, 6].map(d => faces.filter(f => f.neighbors.length === d).length)).toEqual([6, 18, 37])
  const center = faces[topologyPresets.graphene.opening].center
  expect(Math.hypot(center.x, center.y)).toBeLessThan(1e-12)
})

it('closes all seven nanotube rows around the circumference and faces the cylinder outward', () => {
  const { atoms, faces, meta } = topologyPresets.nanotube.create()
  expect(atoms.every(p => Math.abs(Math.hypot(p.x, p.z) - 0.62) < 1e-10)).toBe(true)
  expect(Math.max(...atoms.map(p => p.y))).toBeCloseTo(0.81, 6)
  expect(Math.min(...atoms.map(p => p.y))).toBeCloseTo(-0.81, 6)
  expect(meta.innerCoreRadius).toBeCloseTo(0.91 * 0.62, 6)
  expect(meta.innerCoreHeight).toBeGreaterThan(1.4)
  expect(meta.innerCoreHeight).toBeLessThan(1.62)
  for (const face of faces) {
    const row = Math.floor(face.id / 12), col = face.id % 12
    expect(face.neighbors).toContain(row * 12 + (col + 1) % 12)
    expect(face.neighbors).toHaveLength(row === 0 || row === 6 ? 4 : 6)
    expect(face.normal.x * face.center.x + face.normal.z * face.center.z).toBeGreaterThan(0)
  }
})

const tubeCases = [
  { n: 12, m: 0, counts: [192, 276, 84], angle: 0, diameter: 0.939650784, type: '锯齿型 (Zigzag)', electronic: '金属性' },
  { n: 7, m: 7, counts: [210, 301, 91], angle: 30, diameter: 0.949388358, type: '扶手椅型 (Armchair)', electronic: '金属性' },
  { n: 9, m: 4, counts: [196, 281, 85], angle: 17.480170203, diameter: 0.903048457, type: '手性型 (Chiral)', electronic: '半导体性' },
  { n: 10, m: 4, counts: [200, 286, 86], angle: 16.102113752, diameter: 0.978019544, type: '手性型 (Chiral)', electronic: '金属性' },
  { n: 8, m: 0, counts: [192, 280, 88], angle: 0, diameter: 0.626433856, type: '锯齿型 (Zigzag)', electronic: '半导体性' },
  { n: 8, m: 5, counts: [196, 281, 85], angle: 22.410910531, diameter: 0.889365113, type: '手性型 (Chiral)', electronic: '金属性' },
  { n: 11, m: 2, counts: [196, 281, 85], angle: 8.213210702, diameter: 0.949388358, type: '手性型 (Chiral)', electronic: '金属性' },
  { n: 14, m: 0, counts: [224, 322, 98], angle: 0, diameter: 1.096259248, type: '锯齿型 (Zigzag)', electronic: '半导体性' },
  { n: 5, m: 4, counts: [188, 273, 85], angle: 26.329503492, diameter: 0.611575603, type: '手性型 (Chiral)', electronic: '半导体性' },
]

it.each(tubeCases)('unrolls CNT($n,$m) into regular graphene at the specified bond angle', ({ n, m, counts, angle }) => {
  const { atoms, edges, faces } = topologyPresets.nanotube.create(n, m)
  expect([atoms.length, edges.length, faces.length]).toEqual(counts)
  const radius = Math.hypot(atoms[0].x, atoms[0].z)
  const circumference = Math.sqrt(n * n + n * m + m * m)
  const bondLength = 2 * Math.PI * radius / (Math.sqrt(3) * circumference)
  expect(atoms.every(p => Math.abs(Math.hypot(p.x, p.z) - radius) < 1e-10)).toBe(true)
  expect(Math.max(radius, ...atoms.map(p => Math.abs(p.y)))).toBeCloseTo(0.95, 9)
  for (const [a, b] of edges) {
    // Recover signed arc length from the endpoints, including bonds crossing longitude zero.
    const arc = radius * Math.atan2(a.z * b.x - a.x * b.z, a.x * b.x + a.z * b.z)
    const rise = b.y - a.y
    expect(Math.hypot(arc, rise)).toBeCloseTo(bondLength, 10)
    const direction = Math.atan2(rise, arc) + angle * Math.PI / 180
    expect(Math.cos(6 * direction)).toBeCloseTo(-1, 9)
  }
})

function components(graph: Map<number, number[]>) {
  const unseen = new Set(graph.keys()), groups: number[][] = []
  for (const start of unseen) {
    const group: number[] = [], stack = [start]
    while (stack.length) {
      const id = stack.pop()!
      if (unseen.delete(id)) {
        group.push(id)
        stack.push(...graph.get(id)!)
      }
    }
    groups.push(group)
  }
  return groups
}

it('welds every permitted CNT into one connected sheet with two recessed, closed rims', () => {
  for (let n = 1; n <= 14; n++) for (let m = 0; m <= n; m++) {
    const norm = n * n + n * m + m * m
    if (norm < 7.5 ** 2 || norm > 14.5 ** 2) continue
    const { atoms, edges, faces, meta } = topologyPresets.nanotube.create(n, m)
    const ids = new Map(atoms.map((v, i) => [v, i]))
    const bond = (a: Vec3, b: Vec3) => edgeKey(ids.get(a)!, ids.get(b)!)
    const owners = new Map<string, number[]>()
    for (const face of faces) {
      expect(face.kind).toBe('hexagon')
      expect(new Set(face.vertices).size).toBe(6)
      expect(face.normal.x * face.center.x + face.normal.z * face.center.z).toBeGreaterThan(0)
      face.vertices.forEach((a, i) => {
        const b = face.vertices[(i + 1) % 6], k = bond(a, b)
        expect(winding(face.center, a, b, face.normal)).toBeGreaterThan(0)
        owners.set(k, [...owners.get(k) ?? [], face.id])
      })
    }
    expect(atoms.length - edges.length + faces.length).toBe(0)
    expect(meta.eulerChi).toBe(0)
    expect(new Set(atoms.map(key)).size).toBe(atoms.length)
    expect(edges.map(([a, b]) => bond(a, b)).sort()).toEqual([...owners.keys()].sort())
    const neighbors = faces.map(() => [] as number[]), rim = new Map<number, number[]>()
    const rimFaces = new Set<number>()
    for (const [a, b] of edges) {
      const rings = owners.get(bond(a, b))!
      expect([1, 2]).toContain(rings.length)
      if (rings.length === 2) {
        neighbors[rings[0]].push(rings[1])
        neighbors[rings[1]].push(rings[0])
      } else {
        rimFaces.add(rings[0])
        const u = ids.get(a)!, v = ids.get(b)!
        rim.set(u, [...rim.get(u) ?? [], v])
        rim.set(v, [...rim.get(v) ?? [], u])
      }
    }
    for (const { id, neighbors: actual } of faces) {
      expect([...actual].sort()).toEqual(neighbors[id].sort())
      if (!rimFaces.has(id)) expect(new Set(actual).size).toBe(6)
    }
    expect(components(new Map(faces.map(f => [f.id, f.neighbors])))).toHaveLength(1)
    const rims = components(rim)
    expect(rims.map(loop => loop.length)).toEqual([2 * (n + m), 2 * (n + m)])
    expect(meta.boundaryEdges).toBe(4 * (n + m))
    expect([...rim.values()].every(adjacent => adjacent.length === 2)).toBe(true)
    const rimHeights = rims.map(loop => loop.map(i => atoms[i].y))
    const lower = rimHeights.find(ys => ys.every(y => y < 0))!
    const upper = rimHeights.find(ys => ys.every(y => y > 0))!
    const safeHalfHeight = Math.min(-Math.max(...lower), Math.min(...upper))
    expect(meta.innerCoreHeight! / 2).toBeLessThan(safeHalfHeight)
    expect(meta.innerCoreHeight! / 2).toBeGreaterThan(0.94 * safeHalfHeight)
  }
})

it('rejects fractional, reflected, and out-of-range CNT vectors', () => {
  for (const [n, m] of [[8.5, 2], [8, 1.5], [8, -1], [5, 6], [7, 0], [15, 0], [NaN, 2], [8, Infinity]]) {
    expect(() => topologyPresets.nanotube.create(n, m)).toThrow(RangeError)
  }
})

it('lists every playable integer pair in the bounded chiral wedge', () => {
  // Independent row bounds obtained from n²+nm+m² ≤ 14.5² and ≥ 7.5².
  const ranges = [[5, 4, 5], [6, 3, 6], [7, 1, 7], [8, 0, 8], [9, 0, 7],
    [10, 0, 6], [11, 0, 5], [12, 0, 4], [13, 0, 2], [14, 0, 0]]
  const expected = ranges.flatMap(([n, low, high]) => Array.from({ length: high - low + 1 }, (_, i) => [n, low + i]))
  expect(legalChiralVectors.map(v => [v.n, v.m])).toEqual(expected)
  for (const [n, m] of [[4, 4], [6, 2], [8, 9], [14, 1], [8.25, 0]]) {
    expect(() => describeChiralVector(n, m)).toThrow(RangeError)
  }
})

it.each(tubeCases)('identifies the electronic type, physical diameter and chiral angle of CNT($n,$m)', sample => {
  const { n, m, angle, diameter, type, electronic } = sample
  const result = describeChiralVector(n, m)
  expect(result).toMatchObject({ n, m, type, electronic })
  expect(result.thetaDeg).toBeCloseTo(angle, 7)
  expect(result.diameterNm).toBeCloseTo(diameter, 8)
  expect(result.circumference).toBeCloseTo(Math.sqrt(n * n + n * m + m * m), 12)
})

it('sets difficulty from actual face count and reproduces the default CNT mine counts', () => {
  expect(nanotubeMines(84)).toEqual(topologyPresets.nanotube.mines)
  expect(nanotubeMines(91)).toEqual({ light: 12, standard: 17, hard: 24 })
  expect(nanotubeMines(98)).toEqual({ light: 13, standard: 19, hard: 25 })
})

it('selects a central forward-facing six-neighbor opening on every CNT', () => {
  for (const { n, m } of legalChiralVectors) {
    const mesh = createNanotube(n, m), opening = nanotubeOpening(mesh)
    const face = mesh.faces[opening], radius = Math.hypot(face.center.x, face.center.z)
    expect(face.neighbors).toHaveLength(6)
    expect(face.center.z).toBeGreaterThan(0.65 * radius)
    expect(Math.abs(face.center.y)).toBeLessThan(0.23)
    if (n === 12 && m === 0) expect(opening).toBe(topologyPresets.nanotube.opening)
  }
})

it.each(tubeCases)('generates and independently solves no-guess CNT($n,$m) boards in all three difficulties', ({ n, m }) => {
  const mesh = createNanotube(n, m), graph = mesh.faces.map(face => face.neighbors)
  const opening = nanotubeOpening(mesh), counts = nanotubeMines(mesh.faces.length)
  const started = performance.now()
  for (const count of [counts.light, counts.standard, counts.hard]) {
    for (const seed of [1, 37, 2026]) {
      const { mines, meta } = generateMines(graph, count, opening, seed, 'no-guess')
      expect(mines.size).toBe(count)
      expect(meta.verifiedNoGuess).toBe(true)
      expect([opening, ...graph[opening]].every(id => !mines.has(id))).toBe(true)
      expect(solveBoard(graph, mines, opening)).toMatchObject({ solved: true, maxTierUsed: meta.maxTierUsed })
    }
  }
  expect(performance.now() - started).toBeLessThan(5_000)
})

it('joins each Möbius seam ring to the reflected pair in column zero', () => {
  const { faces } = topologyPresets.mobius.create()
  for (const [row, expected] of [[2, 3], [1, 2], [0, 1]].entries()) {
    const face = faces[81 + row]
    expect(face.neighbors.filter(i => i < 4).sort()).toEqual(expected)
    for (const id of expected) expect(faces[id].neighbors).toContain(face.id)
  }
})

it('finishes difficult strip seeds whose first 180 candidates all require guessing', () => {
  const preset = topologyPresets.mobius, graph = preset.create().faces.map(face => face.neighbors)
  for (const seed of [24, 80, 85]) {
    const make = (limit?: number) => generateMines(graph, preset.mines.hard, preset.opening, seed, 'no-guess', limit)
    expect(make(180).meta.verifiedNoGuess).toBe(false)
    const verified = make()
    expect(verified.meta.verifiedNoGuess).toBe(true)
    expect(solveBoard(graph, verified.mines, preset.opening).solved).toBe(true)
  }
})

it.each([['c60', 1, 27], ['c240', 2, 17]] as const)('retains the %s face order and classic opening through the registry', (id, k, first) => {
  const preset = topologyPresets[id], mesh = preset.create()
  expect(mesh.faces).toEqual(generateFullerene(k).faces)
  expect(preset.opening).toBe(first)
  expect(mesh.meta).toMatchObject({ id, surface: 'sphere', doubleSided: false, eulerChi: 2, boundaryEdges: 0 })
})

describe.each([
  { k: 1 as const, sphere: [12, 30, 20], carbon: [60, 90, 32], hexagons: 20 },
  { k: 2 as const, sphere: [42, 120, 80], carbon: [240, 360, 122], hexagons: 110 },
])('frequency $k fullerene', ({ k, sphere, carbon, hexagons }) => {
  it('subdivides and orients the unit icosphere before the one-third truncation', () => {
    const { vertices, triangles } = subdivideIcosahedron(k)
    const edges = new Set<string>(), expectedAtoms = new Set<string>()
    for (const tri of triangles) {
      const [a, b, c] = tri.map(i => vertices[i])
      expect(winding(a, b, c, a)).toBeGreaterThan(0)
      tri.forEach((id, i) => {
        const next = tri[(i + 1) % 3], u = vertices[id], v = vertices[next]
        edges.add(edgeKey(id, next))
        const x = 2 * u.x + v.x, y = 2 * u.y + v.y, z = 2 * u.z + v.z
        const length = Math.hypot(x, y, z)
        expectedAtoms.add(key({ x: x / length, y: y / length, z: z / length }))
      })
    }
    expect([vertices.length, edges.size, triangles.length]).toEqual(sphere)
    vertices.forEach(v => expect(dot(v, v)).toBeCloseTo(1, 12))
    expect(new Set(generateFullerene(k).atoms.map(key))).toEqual(expectedAtoms)
  })

  it('has the specified V/E/F counts, twelve pentagons and spherical Euler characteristic', () => {
    const { atoms, edges, faces } = generateFullerene(k)
    expect([atoms.length, edges.length, faces.length]).toEqual(carbon)
    expect(faces.filter(f => f.kind === 'pentagon')).toHaveLength(12)
    expect(faces.filter(f => f.kind === 'hexagon')).toHaveLength(hexagons)
    expect(atoms.length - edges.length + faces.length).toBe(2)
    expect(new Set(atoms.map(key)).size).toBe(atoms.length)
    atoms.forEach(v => expect(dot(v, v)).toBeCloseTo(1, 12))
  })

  it('winds every ring outward and gives it exactly the neighbors sharing its edges', () => {
    const { atoms, edges, faces } = generateFullerene(k)
    const ids = new Map(atoms.map((v, i) => [key(v), i]))
    const bond = (a: Vec3, b: Vec3) => edgeKey(ids.get(key(a))!, ids.get(key(b))!)
    const owners = new Map<string, number[]>()
    faces.forEach((f, index) => {
      expect(f.id).toBe(index)
      expect(f.vertices.length).toBe(f.kind === 'pentagon' ? 5 : 6)
      expect(new Set(f.neighbors).size).toBe(f.vertices.length)
      expect(dot(f.normal, f.center)).toBeGreaterThan(0)
      expect(dot(f.normal, f.normal)).toBeCloseTo(1, 12)
      f.vertices.forEach((a, i) => {
        const b = f.vertices[(i + 1) % f.vertices.length]
        expect(winding(f.center, a, b, f.normal)).toBeGreaterThan(0)
        const edge = bond(a, b)
        owners.set(edge, [...owners.get(edge) ?? [], f.id])
      })
    })
    expect(new Set(edges.map(([a, b]) => bond(a, b)))).toEqual(new Set(owners.keys()))
    const valences = Array<number>(atoms.length).fill(0)
    for (const [a, b] of edges) {
      valences[ids.get(key(a))!]++
      valences[ids.get(key(b))!]++
    }
    expect(new Set(valences)).toEqual(new Set([3]))
    for (const pair of owners.values()) {
      expect(pair).toHaveLength(2)
      expect(faces[pair[0]].neighbors).toContain(pair[1])
      expect(faces[pair[1]].neighbors).toContain(pair[0])
    }
  })
})

// A zero at 0 opens 1 and 2. With seed 7 and one mine, 3 is mined and 4,5 are safe.
const graph: Graph = [[1, 2], [0, 2, 3, 4], [0, 1, 3], [1, 2, 4, 5], [1, 3, 5], [3, 4]]
const opened = (clue: number): CellView => ({ state: 'revealed', clue })
const hidden: CellView = { state: 'hidden' }
const flagged: CellView = { state: 'flagged' }

describe('graph minesweeper', () => {
  it('records the last safe ring in flood order when one click wins the board', () => {
    // The queue opens 0, 4, 2, 1; the final ring differs from both the click and highest opened ID.
    const board = new Board([[4, 2], [2, 3], [0, 1], [1, 4], [0, 3]], 1, () => new Set([3]))
    expect(board.lastRevealed).toBeUndefined()
    board.toggleFlag(3)
    expect(board.lastRevealed).toBeUndefined()
    board.reveal(0)
    expect(board.status).toBe('won')
    expect(board.lastRevealed).toBe(1)
  })

  it('produces the Mulberry32 reference stream for seed 0', () => {
    const next = Mulberry32(0)
    expect(Array.from({ length: 4 }, () => next() * 2 ** 32)).toEqual([1144304738, 1416247, 958946056, 627933444])
  })

  it.each([1, 2] as const)('replays a frequency-%i layout from the seed and protects the first neighborhood', k => {
    const neighbors = generateFullerene(k).faces.map(f => f.neighbors)
    const first = k === 1 ? 5 : 42, count = k === 1 ? 6 : 22
    function layout(seed: number) {
      const game = new Minesweeper(neighbors, count, seed)
      game.reveal(first)
      expect(game.cells[first]).toEqual(opened(0))
      for (const neighbor of neighbors[first]) expect(game.cells[neighbor].state).toBe('revealed')
      // Keep one known-safe cell flagged in a replay so probing cannot win before hitting a mine.
      const replay = new Minesweeper(neighbors, count, seed)
      replay.toggleFlag(neighbors[first][0])
      replay.reveal(first)
      for (let i = 0; i < neighbors.length && replay.status !== 'lost'; i++) replay.reveal(i)
      const mines = replay.cells.flatMap((c, i) => ['mine', 'exploded', 'flaggedMine'].includes(c.state) ? [i] : [])
      expect(mines).toHaveLength(count)
      expect(mines).not.toContain(first)
      neighbors[first].forEach(n => expect(mines).not.toContain(n))
      return mines
    }
    expect(layout(2026)).toEqual(layout(2026))
    expect(layout(2026)).not.toEqual(layout(2027))
  })

  it('preserves the first click even when every other cell must be mined', () => {
    const game = new Minesweeper(graph, 5, 1)
    game.reveal(0)
    expect(game.cells[0]).toEqual(opened(2))
    expect(game.status).toBe('won')
    expect(() => new Minesweeper(graph, 6, 1)).toThrow()
  })

  it('floods through multiple zeros up to clues and keeps player flags closed', () => {
    const path = [[1], [0, 2], [1, 3], [2, 4], [3]]
    const game = new Minesweeper(path, 1, 2) // first draw picks 4 from [2,3,4]
    game.toggleFlag(2)
    game.reveal(0)
    expect(game.cells).toEqual([opened(0), opened(0), flagged, hidden, hidden])
    game.toggleFlag(2)
    game.reveal(2)
    expect(game.cells).toEqual([opened(0), opened(0), opened(0), opened(1), hidden])
    expect(game.status).toBe('won')
  })

  it('keeps flags reversible, ignores a flagged first click and starts on a reveal', () => {
    const game = new Minesweeper(graph, 1, 7)
    game.toggleFlag(0)
    expect(game.remainingMines).toBe(0)
    expect(game.reveal(0)).toBe(false)
    expect(game.status).toBe('ready')
    game.toggleFlag(0)
    expect(game.remainingMines).toBe(1)
    game.reveal(0)
    expect(game.cells).toEqual([opened(0), opened(1), opened(1), hidden, hidden, hidden])
    expect(game.toggleFlag(1)).toBe(false)
    expect(game.status).toBe('playing')
  })

  it('chords only at a matching flag count, then wins on the last safe cell', () => {
    const game = new Minesweeper(graph, 1, 7)
    game.reveal(0)
    expect(game.reveal(1)).toBe(false)
    game.toggleFlag(3)
    expect(game.reveal(1)).toBe(true)
    expect(game.cells[4]).toEqual(opened(1))
    expect(game.cells[3]).toEqual(flagged)
    expect(game.status).toBe('playing')
    game.reveal(5)
    expect(game.status).toBe('won')
    expect(game.toggleFlag(3)).toBe(false)
    expect(game.reveal(3)).toBe(false)
  })

  it('loses on an incorrectly flagged chord and identifies the wrong flag', () => {
    const game = new Minesweeper(graph, 1, 7)
    game.reveal(0)
    game.toggleFlag(4)
    game.reveal(1)
    expect(game.status).toBe('lost')
    expect(game.cells[3].state).toBe('exploded')
    expect(game.cells[4].state).toBe('wrongFlag')
    expect(game.toggleFlag(5)).toBe(false)
  })

  it('exposes every mine, including correctly flagged ones, on a direct hit', () => {
    const game = new Minesweeper(graph, 3, 7)
    game.reveal(0) // all three outer cells are mines; delay victory with a safe flag in the replay
    const replay = new Minesweeper(graph, 3, 7)
    replay.toggleFlag(2)
    replay.reveal(0)
    replay.toggleFlag(3)
    replay.reveal(4)
    expect(game.status).toBe('won')
    expect(replay.status).toBe('lost')
    expect(replay.cells.map(c => c.state)).toEqual(['revealed', 'revealed', 'wrongFlag', 'flaggedMine', 'exploded', 'mine'])
  })
})

describe('public-information hints', () => {
  const neighbors: Graph = [[1, 2, 3], [0, 2, 3, 4, 5], [0, 1], [0, 1], [1], [1]]
  it.each([
    { clue: 1, action: 'reveal' },
    { clue: 2, action: 'flag' },
  ])('L1 can $action after accounting for flags', ({ clue, action }) => {
    expect(findHint([[1, 2], [0], [0]], [opened(clue), hidden, flagged])).toMatchObject({
      tier: 1, action, targets: [1], sourceCells: [0], reason: expect.any(String),
    })
  })
  it.each([
    { clue: 1, action: 'reveal' },
    { clue: 3, action: 'flag' },
  ])('L2 can $action exactly the two cells in a strict set difference', ({ clue, action }) => {
    const cells = [opened(1), opened(clue), hidden, hidden, hidden, hidden]
    expect(findHint(neighbors, cells)).toMatchObject({
      tier: 2, action, targets: [4, 5], sourceCells: [0, 1], reason: expect.any(String),
    })
    expect(cells.slice(2)).toEqual([hidden, hidden, hidden, hidden])
  })
  it('prefers any direct deduction and declines ambiguous, equal or inconsistent sets', () => {
    expect(findHint(neighbors, [opened(1), opened(4), hidden, hidden, hidden, hidden])?.tier).toBe(1)
    expect(findHint(neighbors, [opened(1), opened(2), hidden, hidden, hidden, hidden])).toBeNull()
    expect(findHint([[2, 3], [2, 3], [0, 1], [0, 1]], [opened(1), opened(1), hidden, hidden])).toBeNull()
    expect(findHint([[1, 2], [0], [0]], [opened(0), flagged, hidden])).toBeNull()
    expect(findHint(neighbors, Array<CellView>(6).fill(hidden))).toBeNull()
  })
})

// Clues come first, followed by hidden cells numbered from 0 within each equation.
function clueBoard(unknownCount: number, equations: [number, number[]][]) {
  const graph: number[][] = Array.from({ length: equations.length + unknownCount }, () => [])
  const cells = [...equations.map(([clue]) => opened(clue)), ...Array<CellView>(unknownCount).fill(hidden)]
  equations.forEach(([, variables], clue) => {
    for (const variable of variables) {
      const id = equations.length + variable
      graph[clue].push(id)
      graph[id].push(clue)
    }
  })
  return { graph, cells }
}

// Count whole-board bit assignments directly from the public view. This oracle does
// not build constraints, split components, or use a solver to deduce forced cells.
function bruteForceRisks(graph: Graph, cells: CellView[], totalMines?: number) {
  const hiddenIds = cells.flatMap((cell, id) => cell.state === 'hidden' ? [id] : [])
  if (hiddenIds.length > 15) throw new Error('Use the exhaustive oracle only on small boards')
  const flags = cells.flatMap((cell, id) => cell.state === 'flagged' ? [id] : [])
  const counts = new Map(hiddenIds.map(id => [id, 0]))
  let layouts = 0
  for (let mask = 0; mask < 2 ** hiddenIds.length; mask++) {
    const mines = new Set(flags)
    hiddenIds.forEach((id, bit) => { if (mask & (1 << bit)) mines.add(id) })
    if (totalMines !== undefined && mines.size !== totalMines) continue
    if (!cells.every((cell, id) => cell.state !== 'revealed' ||
      graph[id].filter(n => mines.has(n)).length === cell.clue)) continue
    layouts++
    for (const id of hiddenIds) {
      if (mines.has(id)) counts.set(id, counts.get(id)! + 1)
    }
  }
  const risks = new Map<number, number>()
  if (layouts) for (const [id, count] of counts) risks.set(id, count / layouts)
  return { layouts, risks }
}

function expectProbabilities(actual: Map<number, number>, expected: Map<number, number>) {
  expect(new Set(actual.keys())).toEqual(new Set(expected.keys()))
  for (const [id, probability] of expected) {
    expect(Math.abs(actual.get(id)! - probability), `mine risk of cell ${id}`).toBeLessThanOrEqual(1e-9)
  }
}

function restoreClueEquation(graph: Graph, cells: CellView[], terms: { cellId: number; weight: number }[]) {
  const coefficients = new Map<number, bigint>()
  let rhs = 0n
  for (const { cellId, weight } of terms) {
    expect(Number.isInteger(weight) && weight !== 0).toBe(true)
    const clue = cells[cellId]
    if (clue.state !== 'revealed') throw new Error(`Equation source ${cellId} has no clue`)
    const factor = BigInt(weight)
    let remaining = clue.clue
    for (const id of graph[cellId]) {
      if (cells[id].state === 'flagged') remaining--
      if (cells[id].state === 'hidden') coefficients.set(id, (coefficients.get(id) ?? 0n) + factor)
    }
    rhs += factor * BigInt(remaining)
  }
  return { coefficients: new Map([...coefficients].filter(([, factor]) => factor !== 0n)), rhs }
}

function readDisplayedEquation(text: string) {
  const [left, conclusion] = text.split('⇒')
  expect(conclusion).toBeDefined()
  const terms = [...left.matchAll(/([+−-]?)\s*(\d*)\s*[·×*]?\s*R(\d+)/g)].map(match => ({
    cellId: Number(match[3]) - 1,
    weight: Number(match[2] || 1) * (match[1] === '-' || match[1] === '−' ? -1 : 1),
  }))
  return { terms, conclusion, abbreviated: /…|\.\.\./.test(left) }
}

describe('L3 equation provenance', () => {
  it('returns the signed source weights of the extremal row a − d = −1', () => {
    const { graph, cells } = clueBoard(4, [[1, [0, 1, 2]], [2, [1, 2, 3]]])
    const hint = solveGame(graph, cells, undefined, { maxTier: 3 })
    expect(hint).toMatchObject({ tier: 3, targets: [2], equation: expect.any(String) })
    const terms = hint!.equationTerms!
    expect(restoreClueEquation(graph, cells, terms)).toEqual({
      coefficients: new Map([[2, 1n], [5, -1n]]), rhs: -1n,
    })
    const display = readDisplayedEquation(hint!.equation!)
    expect(display.terms).toEqual([{ cellId: 0, weight: 1 }, { cellId: 1, weight: -1 }])
    expect(display.terms).toEqual(terms)
    expect(display.conclusion).toMatch(/R3\s*安全/)
    expect(display.conclusion).toMatch(/R6\s*必雷/)
    expect(display.abbreviated).toBe(false)
  })

  it('recovers the integer row 2z = 0 with a coefficient of two and a pre-existing flag', () => {
    // Each of A, B, C contains two cells. 2(A+B+C+z) − (A+B) − (B+C) − (C+A) = 2z.
    const { graph, cells } = clueBoard(8, [
      [2, [0, 1, 2, 3]], [2, [2, 3, 4, 5]], [2, [4, 5, 0, 1]], [4, [0, 1, 2, 3, 4, 5, 6, 7]],
    ])
    cells[11] = flagged
    const hint = solveGame(graph, cells, undefined, { maxTier: 3 })
    expect(hint).toMatchObject({ tier: 3, action: 'reveal', targets: [10] })
    const terms = hint!.equationTerms!
    expect(restoreClueEquation(graph, cells, terms)).toEqual({ coefficients: new Map([[10, 2n]]), rhs: 0n })
    const display = readDisplayedEquation(hint!.equation!)
    expect(display.terms).toEqual(terms)
    expect(terms).toContainEqual({ cellId: 3, weight: 2 })
    expect(display.conclusion).toMatch(/R11\s*安全/)
  })

  it('keeps a canceled pivot clue out of both the exact certificate and displayed sources', () => {
    const { graph, cells } = clueBoard(7, [
      [2, [0, 2, 5, 6]], [1, [0, 1]], [1, [2, 3]], [2, [0, 1, 2, 3, 4]],
    ])
    const hint = findHint(graph, cells, undefined, { maxTier: 3 })
    expect(hint).toMatchObject({ tier: 3, targets: [8] })
    const terms = hint!.equationTerms!
    expect(terms).toHaveLength(3)
    expect(terms.some(term => term.cellId === 0)).toBe(false)
    expect(readDisplayedEquation(hint!.equation!).terms).toEqual(terms)
    expect(restoreClueEquation(graph, cells, terms)).toEqual({ coefficients: new Map([[8, 1n]]), rhs: 0n })
  })

  it('shows five one-based sources with an ellipsis while preserving every term of z = 1', () => {
    // Five disjoint pairs each contain one mine. Subtracting them from the last clue leaves z alone.
    const pairs: [number, number[]][] = Array.from({ length: 5 }, (_, i) => [1, [2 * i, 2 * i + 1]])
    const { graph, cells } = clueBoard(11, [...pairs, [6, Array.from({ length: 11 }, (_, id) => id)]])
    const hint = solveGame(graph, cells, undefined, { maxTier: 3 })
    expect(hint).toMatchObject({ tier: 3, action: 'flag', targets: [16] })
    const terms = hint!.equationTerms!
    expect(terms).toHaveLength(6)
    expect(new Set(terms.map(term => term.cellId))).toEqual(new Set(hint!.sourceCells))
    expect(restoreClueEquation(graph, cells, terms)).toEqual({ coefficients: new Map([[16, 1n]]), rhs: 1n })
    const display = readDisplayedEquation(hint!.equation!)
    expect(display.terms).toEqual(terms.slice(0, 5))
    expect(display.abbreviated).toBe(true)
    expect(display.conclusion).toMatch(/R17\s*必雷/)
  })

  it('preserves the exact certificate when a signed clue coefficient crosses binary64 integer precision', () => {
    // Each pair G_i sums to one. Every clue i contains G_i and the earlier groups of opposite parity.
    // The triangular equations fix every pair sum. Subtracting G_81 from the final clue gives z=0.
    const groups = 82, z = 2 * groups
    const equations: [number, number[]][] = []
    for (let i = 0; i < groups; i++) {
      const variables: number[] = []
      for (let j = 0; j <= i; j++) {
        if (j === i || (i + j) % 2 === 1) variables.push(2 * j, 2 * j + 1)
      }
      equations.push([variables.length / 2, variables])
    }
    equations.push([1, [z - 2, z - 1, z]])
    const { graph, cells } = clueBoard(z + 1, equations)
    const hint = solveGame(graph, cells, undefined, { maxTier: 3 })
    const target = equations.length + z
    expect(hint).toMatchObject({ tier: 3, action: 'reveal', targets: [target] })
    const terms = hint!.equationTerms!
    expect(restoreClueEquation(graph, cells, terms)).toEqual({ coefficients: new Map([[target, 1n]]), rhs: 0n })
    const coefficient = (id: number) => terms.filter(term => term.cellId === id)
      .reduce((sum, term) => sum + BigInt(term.weight), 0n)
    expect(coefficient(0)).toBe(37_889_062_373_143_906n)
    expect(coefficient(1)).toBe(-23_416_728_348_467_685n)
  })
})

describe('public mine risk map', () => {
  it('matches every exhaustive marginal of two independent frontiers coupled by three sea cells', () => {
    const { graph, cells } = clueBoard(10, [
      [1, [0, 1]], [1, [1, 2]], [1, [1, 3]], [1, [4, 5]], [1, [5, 6]],
    ])
    const oracle = bruteForceRisks(graph, cells, 4)
    expect(oracle.layouts).toBe(7)
    const result = computeRiskMap(graph, cells, 4)
    expect(result).toMatchObject({ hasConflict: false, truncatedComponents: 0 })
    const frontierRisks = new Map([...oracle.risks].filter(([id]) => id < 12))
    expectProbabilities(result.cellRisks, frontierRisks)
    for (const sea of [12, 13, 14]) {
      expect(result.seaRisk).toBeTypeOf('number')
      expect(Math.abs(result.seaRisk! - oracle.risks.get(sea)!)).toBeLessThanOrEqual(1e-9)
    }
  })

  it('preserves local model multiplicities without a total and leaves unconstrained sea risk unknown', () => {
    // Removing the existing flag gives a+b+c=1, c+d=1. Its mine sets are {a,d}, {b,d} and {c}.
    // An independent pair and a sea cell remain.
    const { graph, cells } = clueBoard(8, [
      [2, [0, 1, 2, 6]], [1, [2, 3]], [1, [4, 5]],
    ])
    cells[9] = flagged
    const oracle = bruteForceRisks(graph, cells)
    expect(oracle.layouts).toBe(12)
    expect(oracle.risks.get(6)).toBe(2 / 3)
    const result = computeRiskMap(graph, cells)
    expect(result).toMatchObject({ hasConflict: false, truncatedComponents: 0, seaRisk: null })
    expectProbabilities(result.cellRisks, new Map([...oracle.risks].filter(([id]) => id !== 10)))
  })

  it('conditions on existing flags when only a common sea probability is available', () => {
    const { graph, cells } = clueBoard(5, [])
    cells[2] = flagged
    expect(computeRiskMap(graph, cells, 2)).toEqual({
      cellRisks: new Map(), seaRisk: 1 / 4, truncatedComponents: 0, hasConflict: false,
      cellEvidence: new Map([0, 1, 3, 4].map(id => [id, {
        componentSize: 0, totalSolutions: 4n, mineSolutions: 1n, source: 'sea',
      }])),
    })
    expect(computeRiskMap(graph, cells)).toEqual({
      cellRisks: new Map(), cellEvidence: new Map(), seaRisk: null, truncatedComponents: 0, hasConflict: false,
    })
  })

  it.each([0, 1])('computes exact sea risk %i at a total-mine boundary', mine => {
    const { graph, cells } = clueBoard(5, [[1, [0, 1]]])
    const total = 1 + 3 * mine
    const { risks, layouts } = bruteForceRisks(graph, cells, total)
    expect(layouts).toBe(2)
    const result = computeRiskMap(graph, cells, total)
    expect(result).toMatchObject({ seaRisk: mine, hasConflict: false, truncatedComponents: 0 })
    for (const [id, probability] of risks) {
      expect(id <= 2 ? result.cellRisks.get(id) : result.cellRisks.get(id) ?? result.seaRisk).toBe(probability)
    }
  })

  it('keeps a possible safe assignment distinct from a certain mine after probability rounding', () => {
    // Exactly one of the center and each of its 18 leaves is mined. With 19 mines total,
    // the two multiplicities are C(180,18) and 180. The center marginal rounds to 1 in binary64.
    const spokes: [number, number[]][] = Array.from({ length: 18 }, (_, i) => [1, [0, i + 1]])
    const { graph, cells } = clueBoard(199, spokes)
    const result = computeRiskMap(graph, cells, 19)
    expect(result).toMatchObject({ hasConflict: false, truncatedComponents: 0 })
    const center = result.cellRisks.get(18)!, leaf = result.cellRisks.get(19)!
    expect(center).toBeGreaterThan(1 - 1e-9)
    expect(center).toBeLessThan(1)
    expect(leaf).toBeGreaterThan(0)
    expect(leaf).toBeLessThan(1e-9)
  })

  it('peels L1, L2 and signed L3 deductions before applying the connected-component cap', () => {
    // q=1 gives c=0 by subtracting a+b=1. The two remaining clues then give d−g=−1.
    // g originally connects both small pairs to the 29-variable component.
    const bulk = [4, ...Array.from({ length: 28 }, (_, i) => i + 9)]
    const { graph, cells } = clueBoard(38, [
      [1, [0]], [1, [1, 2]], [2, [0, 1, 2, 3]], [1, [5, 6, 7]], [2, [3, 6, 7, 8]], [15, [8, ...bulk]],
    ])
    // c is physically next to a still ambiguous bulk cell. A proved-safe cell has no public clue of its own.
    graph[9].push(10)
    graph[10].push(9)
    const original = structuredClone(cells)
    const result = computeRiskMap(graph, cells)
    expect(result).toMatchObject({ hasConflict: false, truncatedComponents: 1, seaRisk: null })
    expectProbabilities(result.cellRisks, new Map([
      [6, 1], [7, 0.5], [8, 0.5], [9, 0], [11, 0], [12, 0.5], [13, 0.5], [14, 1],
    ]))
    expect(cells).toEqual(original)
  })

  it('maps every locally forced binary value even when no L3 row reaches an extremum', () => {
    // 2a+d=1 has the sole binary solution (a,b,c,d)=(0,1,0,1).
    const { graph, cells } = clueBoard(4, [[1, [0, 1]], [1, [1, 2]], [1, [0, 2, 3]]])
    const oracle = bruteForceRisks(graph, cells)
    expect(oracle.layouts).toBe(1)
    const result = computeRiskMap(graph, cells)
    expect(result).toMatchObject({ hasConflict: false, truncatedComponents: 0, seaRisk: null })
    expectProbabilities(result.cellRisks, oracle.risks)
  })

  it('returns an empty map for a binary-infeasible local odd cycle despite an independent safe cell', () => {
    const { graph, cells } = clueBoard(4, [
      [0, [3]], [1, [0, 1]], [1, [1, 2]], [1, [0, 2]],
    ])
    expect(bruteForceRisks(graph, cells).layouts).toBe(0)
    expect(computeRiskMap(graph, cells)).toEqual({
      cellRisks: new Map(), cellEvidence: new Map(), seaRisk: null, truncatedComponents: 0, hasConflict: true,
    })
  })

  it('withdraws all risks when two player flags exceed one visible neighbor clue', () => {
    const { graph, cells } = clueBoard(4, [[1, [0, 1, 2]]])
    cells[1] = cells[2] = flagged
    expect(bruteForceRisks(graph, cells, 3).layouts).toBe(0)
    expect(computeRiskMap(graph, cells, 3)).toEqual({
      cellRisks: new Map(), cellEvidence: new Map(), seaRisk: null, truncatedComponents: 0, hasConflict: true,
    })
  })

  it('detects a missing global mine-count coefficient across individually satisfiable components', () => {
    // Each star contains one or three mines. Three mines across both stars have no support.
    const { graph, cells } = clueBoard(8, [
      [1, [0, 1]], [1, [0, 2]], [1, [0, 3]], [1, [4, 5]], [1, [4, 6]], [1, [4, 7]],
    ])
    expect(bruteForceRisks(graph, cells).layouts).toBe(4)
    expect(bruteForceRisks(graph, cells, 3).layouts).toBe(0)
    expect(computeRiskMap(graph, cells, 3)).toEqual({
      cellRisks: new Map(), cellEvidence: new Map(), seaRisk: null, truncatedComponents: 0, hasConflict: true,
    })
  })

  it.each([false, true])('counts both truncation limits and avoids sampled marginals (given total = %s)', withTotal => {
    // 29 variables exceed the size limit; C(17,8)=24,310 exceeds the solution limit.
    // The small star contains either its center (one mine) or both leaves (two mines).
    const a = Array.from({ length: 29 }, (_, i) => i)
    const b = Array.from({ length: 17 }, (_, i) => i + 29)
    const { graph, cells } = clueBoard(51, [[14, a], [8, b], [1, [46, 47]], [1, [47, 48]]])
    const result = computeRiskMap(graph, cells, withTotal ? 24 : undefined)
    expect(result).toMatchObject({ hasConflict: false, truncatedComponents: 2, seaRisk: null })
    for (const id of [...a, ...b, 49, 50]) expect(result.cellRisks.has(id + 4)).toBe(false)
    if (withTotal) {
      // After both broad sums, two mines remain for the star and two sea cells. If a
      // marginal survives truncation it must weight the center model twice (two choices in the sea).
      const exact = new Map([[50, 1 / 3], [51, 2 / 3], [52, 1 / 3]])
      for (const [id, risk] of result.cellRisks) {
        expect(Math.abs(risk - exact.get(id)!)).toBeLessThanOrEqual(1e-9)
      }
    } else {
      expectProbabilities(result.cellRisks, new Map([[50, 0.5], [51, 0.5], [52, 0.5]]))
    }
  })

  it('reports a proved local conflict even when a separate frontier is too large to search', () => {
    const bulk = Array.from({ length: 29 }, (_, i) => i)
    const { graph, cells } = clueBoard(32, [
      [14, bulk], [1, [29, 30]], [1, [30, 31]], [1, [29, 31]],
    ])
    const result = computeRiskMap(graph, cells)
    expect(result).toMatchObject({ cellRisks: new Map(), seaRisk: null, hasConflict: true })
    expect(result.cellRisks.size).toBe(0)
  })

  it('times an exact C240 classic Seed 46 midgame across warmed, independent batches', () => {
    const preset = topologyPresets.c240
    const graph = preset.create().faces.map(face => face.neighbors)
    const game = new Minesweeper(graph, preset.mines.standard, 46, { mode: 'classic' })
    game.reveal(preset.opening)
    game.applyDeduction('flag', [62, 120, 85, 7])
    game.applyDeduction('reveal', [49])
    game.applyDeduction('flag', [44])
    game.applyDeduction('reveal', [43, 45])
    expect([game.status, game.revealedCount, game.remainingMines]).toEqual(['playing', 54, 17])

    const sample = computeRiskMap(graph, game.cells, game.mineCount)
    expect(sample).toMatchObject({ hasConflict: false, truncatedComponents: 0 })
    expect(sample.cellRisks.size).toBe(27)
    expect([...sample.cellRisks.values()].filter(p => p > 0 && p < 1)).toHaveLength(12)
    // Direct enumeration of the original 27 frontier cells gives 1,4,5,2 assignments
    // with 11,12,13,14 mines. Placing the balance among 36 sea cells yields 3,764,565 boards.
    expect(Math.abs(sample.seaRisk! - 567987 / 3764565)).toBeLessThanOrEqual(1e-9)
    expect(Math.abs(sample.cellRisks.get(11)! - 2760681 / 3764565)).toBeLessThanOrEqual(1e-9)

    const warmup = 20, batches = 7, calls = 40
    for (let i = 0; i < warmup; i++) computeRiskMap(graph, game.cells, game.mineCount)
    const averages: number[] = []
    let reportedCells = 0
    for (let batch = 0; batch < batches; batch++) {
      const views = Array.from({ length: calls }, () => game.cells)
      const start = performance.now()
      for (const view of views) reportedCells += computeRiskMap(graph, view, game.mineCount).cellRisks.size
      averages.push((performance.now() - start) / calls)
    }
    expect(reportedCells).toBe(batches * calls * 27)
    const median = [...averages].sort((a, b) => a - b)[Math.floor(batches / 2)]
    expect(median).toBeLessThan(5)
    if (process.env.BUCKYMINE_RISK_BENCH === '1') {
      const mean = averages.reduce((a, b) => a + b, 0) / batches
      console.info(`C240 seed 46, ${warmup} warmups, ${batches} × ${calls}: ${mean.toFixed(4)} ms/call mean`,
        `(batch means: ${averages.map(ms => ms.toFixed(4)).join(', ')} ms)`)
    }
  })
})

describe('advanced public-information hints', () => {
  it('declines a move when a player flag makes two visible clues disagree on the same neighbors', () => {
    const { graph, cells } = clueBoard(4, [[1, [0, 1, 2]], [1, [0, 1]]])
    cells[4] = flagged
    expect(solveGame(graph, cells, 2)).toBeNull()
    expect(findHint(graph, cells, 2)).toBeNull()
  })

  it('shows a positive risk below the display precision as an inequality', () => {
    const { graph, cells } = clueBoard(26, [1, 2, 3, 4, 5].map(id => [1, [0, id]]))
    const hint = findHint(graph, cells, 5)
    expect(hint).toMatchObject({ tier: 'prob', action: 'guess', probability: 1 / 4846 })
    expect(hint?.reason).toContain('<0.1%')
  })

  it.each([
    { sum: 2, action: 'reveal' }, { sum: 3, action: 'flag' },
  ])('L3 can $action a cell and drops canceled clues from its explanation', ({ sum, action }) => {
    // (a+b+c+d+e) - (a+b) - (c+d) = e. The first pivot's unrelated clue cancels.
    const { graph, cells } = clueBoard(7, [
      [2, [0, 2, 5, 6]], [1, [0, 1]], [1, [2, 3]], [sum, [0, 1, 2, 3, 4]],
    ])
    expect(findHint(graph, cells, undefined, { maxTier: 2 })).toBeNull()
    const hint = findHint(graph, cells, undefined, { maxTier: 3 })
    expect(hint).toMatchObject({ tier: 3, action, targets: [8] })
    expect(new Set(hint!.sourceCells)).toEqual(new Set([1, 2, 3]))
    expect(hint!.reason).toMatch(/[\u4e00-\u9fff]/)
  })

  it.each([
    { left: 1, right: 2, safe: 2 }, { left: 2, right: 1, safe: 5 },
  ])('L3 detects the signed bound of a-d=$left-$right and reveals its safe cell', ({ left, right, safe }) => {
    const { graph, cells } = clueBoard(4, [[left, [0, 1, 2]], [right, [1, 2, 3]]])
    expect(solveGame(graph, cells, undefined, { maxTier: 2 })).toBeNull()
    const hint = solveGame(graph, cells, undefined, { maxTier: 3 })
    expect(hint).toMatchObject({ tier: 3, action: 'reveal', targets: [safe] })
    expect(new Set(hint!.sourceCells)).toEqual(new Set([0, 1]))
  })

  it('uses local L4 enumeration when binary parity fixes a real-valued RREF interval', () => {
    // a+b=b+c=a+c+d=1 implies 2a+d=1. The only binary solution is (0,1,0,1).
    const { graph, cells } = clueBoard(4, [[1, [0, 1]], [1, [1, 2]], [1, [0, 2, 3]]])
    expect(findHint(graph, cells, undefined, { maxTier: 3 })).toBeNull()
    const hint = findHint(graph, cells, undefined, { maxTier: 4 })
    expect(hint?.tier).toBe(4)
    expect(hint!.targets.length).toBeGreaterThan(0)
    const possibleTargets = hint!.action === 'reveal' ? [3, 5] : [4, 6]
    for (const target of hint!.targets) expect(possibleTargets).toContain(target)
  })

  it('weights exact risk by both independent component counts and the number of sea placements', () => {
    // First component has 1 or 3 mines, the second 1 or 2. At four mines and three sea
    // cells the four branch weights are 3, 3, 1, 0. Only the first component's leaves have risk 1/7.
    const { graph, cells } = clueBoard(10, [
      [1, [0, 1]], [1, [1, 2]], [1, [1, 3]], [1, [4, 5]], [1, [5, 6]],
    ])
    const hint = findHint(graph, cells, 4)
    expect(hint).toMatchObject({ tier: 'prob', action: 'guess', probability: expect.closeTo(1 / 7, 12) })
    expect(hint!.targets).toHaveLength(1)
    expect([5, 7, 8]).toContain(hint!.targets[0])
  })

  it('counts distinct assignments having the same component mine count', () => {
    // a+b+c=1 and c+d=1. For three total mines and three sea cells,
    // c=1 has three completions, and each of (a,d) and (b,d) has another three.
    const { graph, cells } = clueBoard(7, [[1, [0, 1, 2]], [1, [2, 3]]])
    const hint = findHint(graph, cells, 3)
    expect(hint).toMatchObject({ tier: 'prob', action: 'guess', probability: expect.closeTo(1 / 3, 12) })
    expect([2, 3, 4]).toContain(hint!.targets[0])
  })

  it('can select a free sea cell as the safest guess', () => {
    const { graph, cells } = clueBoard(6, [[1, [0, 1]]])
    const hint = findHint(graph, cells, 2)
    expect(hint).toMatchObject({ tier: 'prob', action: 'guess', probability: 0.25 })
    expect([3, 4, 5, 6]).toContain(hint!.targets[0])
  })

  it('uses exact global mine-count support across independent frontiers after subtracting flags', () => {
    // A has 1 or 2 mines. B and C each have 1 or 3, so B+C has 2, 4 or 6.
    // With 5 remaining only A=1 works. Every variable in B and C can still change.
    const { graph, cells } = clueBoard(12, [
      [1, [0, 1]], [1, [1, 2]], [1, [3, 4]], [1, [4, 5]], [1, [4, 6]],
      [1, [7, 8]], [1, [8, 9]], [1, [8, 10]],
    ])
    cells[19] = flagged
    expect(solveGame(graph, cells)).toBeNull()
    expect(solveGame(graph, cells, 6, { maxTier: 3 })).toBeNull()
    const hint = solveGame(graph, cells, 6)
    expect(hint?.tier).toBe(4)
    expect(hint!.targets.length).toBeGreaterThan(0)
    const forced = hint!.action === 'reveal' ? [8, 10] : [9]
    for (const target of hint!.targets) expect(forced).toContain(target)
  })

  it.each([
    { total: 1, action: 'reveal' }, { total: 4, action: 'flag' },
  ])('global coupling can $action all sea cells while the component remains ambiguous', ({ total, action }) => {
    const { graph, cells } = clueBoard(5, [[1, [0, 1]]])
    const hint = solveGame(graph, cells, total)
    expect(hint).toMatchObject({ tier: 4, action })
    expect(new Set(hint!.targets)).toEqual(new Set([3, 4, 5]))
  })

  it.each([
    { total: 1, action: 'reveal' }, { total: 3, action: 'flag' },
  ])('global extremes can $action every hidden cell without a frontier', ({ total, action }) => {
    const graph: Graph = [[], [], []], cells = [flagged, hidden, hidden]
    expect(solveGame(graph, cells, total, { maxTier: 3 })).toBeNull()
    expect(solveGame(graph, cells, total)).toMatchObject({ tier: 4, action, targets: [1, 2] })
  })

  it.each([
    { width: 29, mines: 1 }, { width: 17, mines: 8 }, // C(17,8) = 24,310 solutions.
  ])('suppresses global and probabilistic claims for a truncated $width-cell frontier', ({ width, mines }) => {
    const frontier = Array.from({ length: width }, (_, id) => id)
    const { graph, cells } = clueBoard(width + 2, [[mines, frontier]])
    // If complete, enumeration would prove both sea cells safe at this total.
    expect(solveGame(graph, cells, mines)).toBeNull()
    expect(findHint(graph, cells, mines)).toBeNull()
    // With one extra mine, a partial count must not become a probability either.
    expect(findHint(graph, cells, mines + 1)).toBeNull()
  })

  it('enumerates a 28-cell frontier with only 28 legal solutions at the size limit', () => {
    const frontier = Array.from({ length: 28 }, (_, id) => id)
    const { graph, cells } = clueBoard(29, [[1, frontier]])
    expect(solveGame(graph, cells, 1)).toMatchObject({ tier: 4, action: 'reveal', targets: [29] })
  })

  it('accepts a complete component with exactly 20,000 solutions', () => {
    // The redundant adjacent-group clues connect the frontier. Its count is C(5,2)^4 × C(2,1).
    const groups: [number, number[]][] = [
      [2, [0, 1, 2, 3, 4]], [2, [5, 6, 7, 8, 9]], [2, [10, 11, 12, 13, 14]],
      [2, [15, 16, 17, 18, 19]], [1, [20, 21]],
    ]
    const bridges: [number, number[]][] = groups.slice(1).map(([clue, variables], i) => [
      groups[i][0] + clue, [...groups[i][1], ...variables],
    ])
    const { graph, cells } = clueBoard(23, [...groups, ...bridges])
    expect(solveGame(graph, cells, 9)).toMatchObject({ tier: 4, action: 'reveal', targets: [31] })
  })

  it('keeps independent local L4 deductions when a different component is truncated', () => {
    const large = Array.from({ length: 29 }, (_, id) => id)
    const { graph, cells } = clueBoard(33, [
      [1, large], [1, [29, 30]], [1, [30, 31]], [1, [29, 31, 32]],
    ])
    const hint = solveGame(graph, cells, 3)
    expect(hint?.tier).toBe(4)
    expect(hint!.targets.length).toBeGreaterThan(0)
    const forced = hint!.action === 'reveal' ? [33, 35] : [34, 36]
    for (const target of hint!.targets) expect(forced).toContain(target)
  })
})

describe('deterministic full-board play', () => {
  const fork: Graph = [[1], [0, 2, 3], [1], [1]]

  it('returns a 50/50 hint and stops either underlying board without guessing', () => {
    const cells = [opened(0), opened(1), hidden, hidden]
    expect(solveGame(fork, cells, 1)).toBeNull()
    expect(findHint(fork, cells)).toBeNull()
    expect(findHint(fork, cells, 1, { maxTier: 3 })).toBeNull()
    const hint = findHint(fork, cells, 1)
    expect(hint).toMatchObject({ tier: 'prob', action: 'guess', probability: 0.5 })
    expect([2, 3]).toContain(hint!.targets[0])
    for (const layout of [[2], [3]]) {
      expect(solveBoard(fork, layout, 0)).toEqual({
        solved: false, maxTierUsed: 1, stepsByTier: { 1: 0, 2: 0, 3: 0, 4: 0 }, totalSteps: 0,
      })
    }
  })

  it('counts one action per hint batch and excludes the initial flood', () => {
    const graph = [[1, 2], [0, 3], [0, 3, 4, 5], [1, 2], [2], [2]]
    // Flag 3, then reveal 4 and 5 together from clue 2.
    expect(solveBoard(graph, new Set([3]), 0, { maxTier: 1 })).toEqual({
      solved: true, maxTierUsed: 1, stepsByTier: { 1: 2, 2: 0, 3: 0, 4: 0 }, totalSteps: 2,
    })
    expect(solveBoard(graph, [], 0)).toEqual({
      solved: true, maxTierUsed: 1, stepsByTier: { 1: 0, 2: 0, 3: 0, 4: 0 }, totalSteps: 0,
    })
  })

  it.each([
    // The zero opening reaches only clues 0 and 1. The newly proven safe cell floods the last safe cell.
    { level: 2, first: 5, mines: [3], graph: [[2, 3, 5], [2, 3, 4, 5], [0, 1, 4], [0, 1], [1, 2], [0, 1]] },
    { level: 3, first: 6, mines: [3, 5], graph: [[6, 2, 3, 4], [6, 3, 4, 5], [0, 4], [0, 1], [0, 1, 2], [1], [0, 1]] },
    // Three open clues form the binary parity fixture. No single RREF row reaches an extremum.
    { level: 4, first: 7, mines: [4, 6], graph: [[3, 4, 7], [4, 5, 7], [3, 5, 6, 7], [0, 2], [0, 1], [1, 2], [2], [0, 1, 2]] },
  ])('solves only when L$level is enabled and reports the deductions actually used', ({ level, graph, mines, first }) => {
    for (const maxTier of [1, 2, 3, 4] as const) {
      const result = solveBoard(graph, mines, first, { maxTier })
      expect(result.solved).toBe(maxTier >= level)
      expect(result.totalSteps).toBe(Object.values(result.stepsByTier).reduce((sum, steps) => sum + steps, 0))
      if (maxTier < level) {
        expect(result.totalSteps).toBe(0)
      } else {
        expect(result.maxTierUsed).toBe(level)
        expect(result.stepsByTier[result.maxTierUsed]).toBeGreaterThan(0)
      }
    }
  })
})

describe('seeded generation', () => {
  // Recorded from the Stage 1.5 game at the default camera center, before changing the sampler.
  it.each([
    {
      model: 'C60', frequency: 1 as const, first: 27, count: 18,
      mines: [1, 4, 13, 19, 20, 31], source: 6, target: 31,
      opening: '..1...101110.....21...000010222.',
    },
    {
      model: 'C240', frequency: 2 as const, first: 17, count: 64,
      mines: [0, 1, 2, 14, 24, 27, 31, 36, 39, 48, 54, 55, 57, 58, 62, 68, 76, 88, 96, 118, 119, 121],
      source: 18, target: 118,
      opening: '...000.2.......0.0111100.1......0001.00....211...1.........211.11001.00011........100012.1101222.1211.1000310.2011........',
    },
  ])('retains the $model classic Seed 1 mine layout, full opening and first hint', fixture => {
    const graph = generateFullerene(fixture.frequency).faces.map(face => face.neighbors)
    const count = fixture.mines.length
    const classic = generateMines(graph, count, fixture.first, 1, 'classic')
    expect(classic.mines).toEqual(new Set(fixture.mines))
    expect(classic.meta).toMatchObject({ mode: 'classic', attempts: 1, verifiedNoGuess: false })

    const game = new Minesweeper(graph, count, 1, { mode: 'classic' })
    game.reveal(fixture.first)
    expect(game.generationMeta).toEqual(classic.meta)
    expect(game.revealedCount).toBe(fixture.count)
    expect(game.cells.map(c => c.state === 'revealed' ? c.clue : '.').join('')).toBe(fixture.opening)
    expect(findHint(graph, game.cells, count)).toMatchObject({
      tier: 1, action: 'flag', sourceCells: [fixture.source], targets: [fixture.target],
    })
    game.reveal(fixture.mines[0])
    expect(game.status).toBe('lost')
    expect(game.cells.flatMap((c, id) => c.state === 'mine' || c.state === 'exploded' ? [id] : [])).toEqual(fixture.mines)
  })

  it.each([
    { model: 'C60', difficulty: 'light', frequency: 1 as const, count: 4, seeds: [0, 17, 50] },
    { model: 'C60', difficulty: 'standard', frequency: 1 as const, count: 6, seeds: [1, 95, 130] },
    { model: 'C60', difficulty: 'hard', frequency: 1 as const, count: 8, seeds: [7, 8, 35] },
    { model: 'C240', difficulty: 'light', frequency: 2 as const, count: 15, seeds: [2, 90, 4095] },
    { model: 'C240', difficulty: 'standard', frequency: 2 as const, count: 22, seeds: [3, 26, 37] },
    { model: 'C240', difficulty: 'hard', frequency: 2 as const, count: 30, seeds: [13, 23, 0xffffffff] },
  ])('certifies and reproduces $model $difficulty across three seeds', ({ frequency, count, seeds }) => {
    const graph = generateFullerene(frequency).faces.map(face => face.neighbors)
    const first = frequency === 1 ? 27 : 17
    const layouts = new Set<string>()
    const started = performance.now()
    for (const seed of seeds) {
      const generated = generateMines(graph, count, first, seed, 'no-guess')
      expect(generated.meta).toMatchObject({ mode: 'no-guess', verifiedNoGuess: true })
      expect(generated.meta.attempts).toBeGreaterThanOrEqual(1)
      expect(generated.meta.attempts).toBeLessThanOrEqual(180)
      expect(generated.mines.size).toBe(count)
      for (const safe of [first, ...graph[first]]) expect(generated.mines.has(safe)).toBe(false)
      expect(solveBoard(graph, generated.mines, first)).toMatchObject({
        solved: true, maxTierUsed: generated.meta.maxTierUsed,
      })
      expect(generateMines(graph, count, first, seed, 'no-guess')).toEqual(generated)
      layouts.add([...generated.mines].sort((a, b) => a - b).join(','))
    }
    expect(layouts.size).toBe(seeds.length)
    expect(performance.now() - started).toBeLessThan(5_000)
  })

  it('retries an ambiguous candidate and keeps the first verified layout as the budget increases', () => {
    // A mine on either fork tip forces a guess. A mine on the isolated cell admits an opening flood.
    const graph = [[1], [0, 2, 3], [1], [1], []], seed = 0
    const success = generateMines(graph, 1, 0, seed, 'no-guess')
    expect(success.mines).toEqual(new Set([4]))
    expect(success.meta.verifiedNoGuess).toBe(true)
    expect(success.meta.attempts).toBeGreaterThan(1)
    const bounded = generateMines(graph, 1, 0, seed, 'no-guess', success.meta.attempts - 1)
    expect(bounded.meta).toMatchObject({ verifiedNoGuess: false, attempts: success.meta.attempts - 1 })
    expect(solveBoard(graph, bounded.mines, 0).solved).toBe(false)
    expect(generateMines(graph, 1, 0, seed, 'no-guess', success.meta.attempts)).toEqual(success)

    const game = new Minesweeper(graph, 1, seed)
    game.toggleFlag(0)
    expect(game.reveal(0)).toBe(false)
    expect(game.generationMeta).toBeUndefined()
    game.toggleFlag(0)
    game.reveal(0)
    expect(game.generationMeta).toEqual(success.meta)
    expect(game.status).toBe('won')
  })

  it.each([0, 3])('bounds an impossible no-guess search to %i attempts with a reproducible fallback', limit => {
    const fork = [[1], [0, 2, 3], [1], [1]]
    const fallback = generateMines(fork, 1, 0, 31, 'no-guess', limit)
    expect(fallback.meta).toMatchObject({ mode: 'no-guess', attempts: limit, verifiedNoGuess: false })
    expect(fallback.mines.size).toBe(1)
    expect([2, 3]).toContain([...fallback.mines][0])
    expect(solveBoard(fork, fallback.mines, 0).solved).toBe(false)
    expect(generateMines(fork, 1, 0, 31, 'no-guess', limit)).toEqual(fallback)
  })

  it('returns a first-click-safe fallback when the mine count cannot protect the neighboring rings', () => {
    const triangle = [[1, 2], [0, 2], [0, 1]]
    const fallback = generateMines(triangle, 2, 0, 1, 'no-guess')
    expect(fallback.mines).toEqual(new Set([1, 2]))
    expect(fallback.meta).toMatchObject({ mode: 'no-guess', attempts: 0, verifiedNoGuess: false })
  })
})

import { EndlessCnt, CNT_WORLD_SCALE } from '../src/core/endlessCnt'
import { coordinateHash, optimalFrontierRisk } from '../src/core/endlessBoard'
import type { EndlessBoard } from '../src/core/endless'
import { EndlessSession } from '../src/ui/endlessSession'

describe('endless chiral CVD growth', () => {
  it.each([[12, 0, 0], [10, 4, 0], [9, 4, 0.93]])('reports the band gap of (%i,%i) in eV', (n, m, expected) => {
    expect(describeChiralVector(n, m).bandGapEv).toBe(expected)
  })

  it('starts with eight complete zigzag rows and a protected catalyst opening', () => {
    const tube = new EndlessCnt(41)
    expect(tube.mesh.faces).toHaveLength(96)
    expect(tube.keys).toHaveLength(96)
    const first = tube.keys.indexOf(tube.opening)
    const neighbors = tube.mesh.faces[first].neighbors.map(i => tube.keys[i])
    expect(tube.reveal(tube.opening)).toBe(true)
    expect(tube.view(tube.opening)).toEqual({ state: 'revealed', clue: 0 })
    expect(neighbors.every(k => tube.view(k).state === 'revealed')).toBe(true)
    expect(tube.status).toBe('playing')
  })

  it.each([[12, 0], [9, 4]])('grows (%i,%i) across a shared rim without moving old atoms', (n, m) => {
    const tube = new EndlessCnt(23, n, m)
    const oldKeys = [...tube.keys], top = tube.hTop
    const oldFaces = new Map(tube.mesh.faces.map(f => [oldKeys[f.id], f]))
    tube.reveal(tube.opening)
    for (const k of oldKeys) {
      if (tube.hTop > top) break
      sweepCntCell(tube, k, 23)
    }
    expect(tube.hTop).toBeGreaterThanOrEqual(top + 3)
    expect(tube.mesh.meta.eulerChi).toBe(0)
    let stitched = 0
    for (const ring of tube.mesh.faces) {
      const before = oldFaces.get(tube.keys[ring.id])
      if (!before) continue
      expect(ring.vertices).toEqual(before.vertices)
      for (const j of ring.neighbors) {
        if (oldFaces.has(tube.keys[j])) continue
        expect(tube.mesh.faces[j].neighbors).toContain(ring.id)
        expect(ring.vertices.filter(v => tube.mesh.faces[j].vertices.includes(v))).toHaveLength(2)
        stitched++
      }
    }
    expect(stitched).toBeGreaterThan(0)
  })

  it('reuses public local clues for deterministic solver moves and risk marginals', () => {
    const tube = new EndlessCnt(23, 9, 4)
    tube.reveal(tube.opening)
    let applied = 0
    for (let step = 0; step < 35; step++) {
      const { keys, graph, cells } = tube.extractLocalSubgraph()
      expect(computeRiskMap(graph, cells).hasConflict).toBe(false)
      const hint = findHint(graph, cells)
      if (!hint || hint.action === 'guess') break
      expect(tube.applyDeduction(hint.action, hint.targets.map(i => keys[i]))).toBe(true)
      expect(tube.status).toBe('playing')
      applied++
    }
    expect(applied).toBeGreaterThan(3)
  })

  it('retains an unresolved lower frontier when the next segment would cut it away', () => {
    const tube = new EndlessCnt(23)
    tube.reveal(tube.opening)
    const old = tube.keys.find(k => tube.view(k).state === 'hidden')!
    for (let i = 0; i < 80 && !tube.growthBlocked; i++) {
      const next = [...tube.keys].reverse().find(k => tube.view(k).state === 'hidden' && !cntMine(tube, k, 23))
      if (!next) break
      tube.reveal(next)
    }
    expect(tube.growthBlocked).toBe(true)
    expect(tube.keys).toContain(old)
    expect(tube.blockedFrontierKey).not.toBeNull()
    expect(computeRiskMap(...cntSolverArgs(tube)).hasConflict).toBe(false)
  })

  it('keeps the default mesh bounded over 35 growths and preserves clues across archived seams', () => {
    const tube = new EndlessCnt(23)
    const initialTop = tube.hTop
    tube.reveal(tube.opening)
    let peak = tube.keys.length
    const benchmark = process.env.BUCKYMINE_CVD_BENCH === '1'
    const climbing = () => benchmark ? tube.maxRevealedH < 502 : tube.hTop < initialTop + 105
    for (let pass = 0; pass < 160 && climbing(); pass++) {
      const snapshot = [...tube.keys]
      const clues = new Map(snapshot.map(k => [k, tube.view(k)]))
      for (const k of snapshot) sweepCntCell(tube, k, 23)
      peak = Math.max(peak, tube.keys.length)
      for (const k of tube.keys) {
        if (clues.get(k)?.state === 'revealed') expect(tube.view(k)).toEqual(clues.get(k))
      }
      expect(computeRiskMap(...cntSolverArgs(tube)).hasConflict).toBe(false)
    }
    if (benchmark) {
      expect(tube.maxRevealedH).toBeGreaterThanOrEqual(502)
      console.info('CVD', { growths: (tube.hTop - initialTop) / 3, hTop: tube.hTop,
        maxRevealedH: tube.maxRevealedH, revealed: tube.revealedCount,
        archived: tube.archivedSafeCount, live: tube.keys.length, peak })
    }
    expect(tube.hTop - initialTop).toBeGreaterThanOrEqual(105)
    expect(peak).toBeLessThanOrEqual(220)
    expect(tube.density).toBe(0.23)
    expect(tube.archivedSafeCount).toBeGreaterThan(700)
    expect(tube.archivedSafeCount + tube.keys.filter(k => tube.view(k).state === 'revealed').length).toBe(tube.revealedCount)
    const { innerCoreCenterY: y, innerCoreHeight: h } = tube.mesh.meta
    expect(y! - h! / 2).toBeGreaterThan(Math.min(...tube.mesh.atoms.map(p => p.y)))
    expect(y! + h! / 2).toBeLessThan(Math.max(...tube.mesh.atoms.map(p => p.y)))
  })

  it('keeps a mistaken flag on the cut editable until the player can correct it', () => {
    // Its four bottom-side neighbors are mines, so only a surviving row can expose this error.
    const tube = new EndlessCnt(177), wrong = '252,36'
    tube.toggleFlag(wrong)
    tube.reveal(tube.opening)
    for (let pass = 0; pass < 4; pass++) {
      for (const k of [...tube.keys]) sweepCntCell(tube, k, 177)
    }
    expect(tube.growthBlocked).toBe(true)
    expect(tube.keys).toContain(wrong)
    expect(tube.toggleFlag(wrong)).toBe(true)
    tube.reveal(wrong)
    for (let pass = 0; pass < 2; pass++) {
      for (const k of [...tube.keys]) sweepCntCell(tube, k, 177)
    }
    expect(tube.hTop).toBeGreaterThan(20)
    expect(computeRiskMap(...cntSolverArgs(tube)).hasConflict).toBe(false)
  })

  it('does not deposit a new segment for a mine clicked on the top rim', () => {
    const tube = new EndlessCnt(0)
    tube.reveal(tube.opening)
    const top = tube.hTop
    const mine = tube.keys.find((k, id) => tube.mesh.faces[id].center.y > CNT_WORLD_SCALE * (top - 1.1)
      && tube.view(k).state === 'hidden' && cntMine(tube, k, 0))!
    expect(tube.reveal(mine)).toBe(true)
    expect(tube.status).toBe('lost')
    expect(tube.hTop).toBe(top)
  })

  it('shows the explosion and freezes all actions after a mine is revealed', () => {
    const tube = new EndlessCnt(23)
    tube.reveal(tube.opening)
    const mine = tube.keys.find(k => tube.view(k).state === 'hidden' && cntMine(tube, k, 23))!
    tube.toggleFlag(mine)
    expect(tube.reveal(mine)).toBe(false)
    tube.toggleFlag(mine)
    expect(tube.reveal(mine)).toBe(true)
    expect(tube.explosionKey).toBe(mine)
    expect(tube.status).toBe('lost')
    expect(tube.view(mine)).toEqual({ state: 'exploded' })
    expect(tube.toggleFlag(tube.opening)).toBe(false)
    expect(tube.applyDeduction('reveal', tube.keys)).toBe(false)
  })
})

function cntSolverArgs(tube: EndlessCnt): [Graph, CellView[]] {
  const { graph, cells } = tube.extractLocalSubgraph()
  return [graph, cells]
}

// Reproduce the seeded integer-coordinate deposits to drive a long, fully cleared climb.
// The separate public-solver test never consults this fixture.
function cntMine(tube: EndlessCnt, k: string, seed: number) {
  const [u, v] = k.split(',').map(Number)
  const h = tube.mesh.faces[tube.keys.indexOf(k)].center.y / CNT_WORLD_SCALE
  return coordinateHash(seed, u, v) < Math.min(0.23, 0.15 + Math.floor((h + 1e-8) / 10) * 0.01)
}

function sweepCntCell(tube: EndlessCnt, k: string, seed: number) {
  if (!tube.keys.includes(k) || tube.view(k).state !== 'hidden') return
  if (cntMine(tube, k, seed)) tube.toggleFlag(k)
  else tube.reveal(k)
}

function evidenceFixture(count: number, equations: [number, number[]][]) {
  const graph = Array.from({ length: count + equations.length }, (): number[] => [])
  const cells: CellView[] = Array.from({ length: count }, () => ({ state: 'hidden' }))
  for (const [clue, variables] of equations) {
    const id = cells.length
    cells.push({ state: 'revealed', clue })
    for (const v of variables) {
      graph[id].push(v)
      graph[v].push(id)
    }
  }
  return { graph, cells, keys: cells.map((_, i) => String(i)) }
}

describe('exact solution counts for heat-map evidence', () => {
  it('counts local assignments in the clicked component and conditions on flags', () => {
    const { graph, cells } = evidenceFixture(8, [[2, [0, 1, 2, 6]], [1, [2, 3]], [1, [4, 5]]])
    cells[6] = { state: 'flagged' }
    // The first component allows {a,d}, {b,d}, {c}. The second allows {e} or {f}.
    const map = computeRiskMap(graph, cells)
    const expected = [[0, 4, 1n, 3n], [1, 4, 1n, 3n], [2, 4, 1n, 3n], [3, 4, 2n, 3n],
      [4, 2, 1n, 2n], [5, 2, 1n, 2n]] as const
    expect(map.cellEvidence?.size).toBe(expected.length)
    for (const [id, componentSize, mineSolutions, totalSolutions] of expected) {
      expect(map.cellEvidence.get(id)).toEqual({ componentSize, totalSolutions, mineSolutions, source: 'component' })
      expect(map.cellRisks.get(id)).toBe(Number(mineSolutions) / Number(totalSolutions))
    }
    expect(map.cellEvidence.has(6)).toBe(false)
    expect(map.cellEvidence.has(7)).toBe(false)
  })

  it('gives the same complete board count to finite coupled frontiers and the exchangeable sea', () => {
    const { graph, cells } = evidenceFixture(8, [[1, [0, 1, 2]], [1, [2, 3]], [1, [4, 5]]])
    // Two 2-mine models or one 1-mine model for a,b,c,d. With the independent pair
    // and two sea cells, four mines allow 2 × 2 × 2 + 1 × 2 × 1 = 10 boards.
    const map = computeRiskMap(graph, cells, 4)
    const mined = [4n, 4n, 2n, 8n, 5n, 5n, 6n, 6n]
    expect(map.cellEvidence?.size).toBe(8)
    for (const [id, mineSolutions] of mined.entries()) {
      expect(map.cellEvidence.get(id)).toEqual({ source: id < 6 ? 'coupled' : 'sea',
        componentSize: id < 4 ? 4 : id < 6 ? 2 : 0, mineSolutions, totalSolutions: 10n })
      expect(map.cellRisks.get(id) ?? map.seaRisk).toBe(Number(mineSolutions) / 10)
    }
  })

  it('retains the exact binomial count for an all-sea board beyond binary64 precision', () => {
    const { graph, cells } = evidenceFixture(70, [])
    const map = computeRiskMap(graph, cells, 35)
    expect(map.cellEvidence?.get(69)).toEqual({ source: 'sea', componentSize: 0,
      mineSolutions: 56093138908331422716n, totalSolutions: 112186277816662845432n })
    expect(map.cellRisks.size).toBe(0)
    expect(map.seaRisk).toBe(0.5)
  })

  it('distinguishes a logical proof from a value forced only by binary enumeration', () => {
    const { graph, cells } = evidenceFixture(6, [[1, [0, 1]], [1, [1, 2]], [1, [0, 2, 3]], [0, [4]], [1, [5]]])
    const map = computeRiskMap(graph, cells)
    expect(map.cellEvidence?.get(4)).toEqual({ source: 'deterministic', componentSize: 1, totalSolutions: 1n, mineSolutions: 0n })
    expect(map.cellEvidence.get(5)).toEqual({ source: 'deterministic', componentSize: 1, totalSolutions: 1n, mineSolutions: 1n })
    expect(map.cellEvidence.get(0)).toEqual({ source: 'component', componentSize: 4, totalSolutions: 1n, mineSolutions: 0n })
    expect(map.cellEvidence.get(3)).toEqual({ source: 'component', componentSize: 4, totalSolutions: 1n, mineSolutions: 1n })
  })

  it('withholds evidence and protection for capped components while retaining complete local counts', () => {
    const wide = Array.from({ length: 29 }, (_, i) => i)
    const many = Array.from({ length: 17 }, (_, i) => 29 + i)
    const local = evidenceFixture(48, [[14, wide], [8, many], [1, [46, 47]]])
    const map = computeRiskMap(local.graph, local.cells)
    expect(map.truncatedComponents).toBe(2)
    expect(map.cellEvidence?.size).toBe(2)
    expect(map.cellEvidence.get(46)).toEqual({ source: 'component', componentSize: 2, totalSolutions: 2n, mineSolutions: 1n })
    expect(optimalFrontierRisk(local, '0')).toBeNull()
    expect(optimalFrontierRisk(local, '29')).toBeNull()
  })

  it('weights endless local solutions by the public mine density instead of counting them equally', () => {
    // A = 1 over {0,1,2}; B = 1 over {2,3}. Layouts: {2} with one mine, {0,3} or {1,3} with two.
    const local = { ...evidenceFixture(4, [[1, [0, 1, 2]], [1, [2, 3]]]), priors: [0.15, 0.15, 0.15, 0.15, 0, 0] }
    const equal = computeRiskMap(local.graph, local.cells)
    expect([0, 1, 2, 3].map(id => equal.cellRisks.get(id))).toEqual([1 / 3, 1 / 3, 1 / 3, 2 / 3])
    const odds = 0.15 / 0.85, total = odds + 2 * odds ** 2
    const weighted = computeRiskMap(local.graph, local.cells, undefined, local.priors)
    expect(weighted.cellRisks.get(0)).toBeCloseTo(odds ** 2 / total, 12)
    expect(weighted.cellRisks.get(2)).toBeCloseTo(odds / total, 12)
    expect(weighted.cellRisks.get(3)).toBeCloseTo(2 * odds ** 2 / total, 12)
    // The shared ring is the riskiest (74%), so equal counting must not make it a protected minimum.
    expect(weighted.cellRisks.get(2)).toBeGreaterThan(0.7)
    expect(optimalFrontierRisk({ ...local, priors: undefined }, '2')).toBe(1 / 3)
    expect(optimalFrontierRisk(local, '2')).toBeNull()
    expect(optimalFrontierRisk(local, '0')).toBeCloseTo(odds ** 2 / total, 12)
    // Counts stay unweighted evidence; a finite mine total ignores priors.
    expect(weighted.cellEvidence.get(2)).toEqual({ source: 'component', componentSize: 4, mineSolutions: 1n, totalSolutions: 3n })
    expect(computeRiskMap(local.graph, local.cells, 2, local.priors).cellRisks.get(2))
      .toBe(computeRiskMap(local.graph, local.cells, 2).cellRisks.get(2))
  })

  it('gives endless boards the density prior of every key in the local subgraph', () => {
    const graphene = new EndlessGraphene(559)
    graphene.reveal(graphene.opening)
    const local = graphene.extractLocalSubgraph()
    expect(local.priors).toHaveLength(local.keys.length)
    local.keys.forEach((key, i) => {
      const [q, r] = key.split(',').map(Number)
      const d = Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r))
      expect(local.priors![i]).toBe(d > 1 ? grapheneDensity(d) : 0)
    })
    const tube = new EndlessCnt(46)
    tube.reveal(tube.opening)
    const cnt = tube.extractLocalSubgraph()
    expect(cnt.priors).toHaveLength(cnt.keys.length)
    expect(cnt.priors![cnt.keys.indexOf(tube.opening)]).toBe(0)
    expect(cnt.priors!.filter(p => p > 0).every(p => p >= 0.15 && p <= 0.23)).toBe(true)
  })

  it('rejects a proven mine and hidden cells outside a numbered frontier', () => {
    const local = evidenceFixture(2, [[1, [0]]])
    expect(optimalFrontierRisk(local, '0')).toBeNull()
    expect(optimalFrontierRisk(local, '1')).toBeNull()
    expect(optimalFrontierRisk(local, '2')).toBeNull()
    local.cells[0] = { state: 'flagged' }
    expect(optimalFrontierRisk(local, '0')).toBeNull()
  })
})

// Risks weight each local solution by the public density prior (15% near the opening).
const shieldWorlds = [
  { world: 'graphene', create: () => new EndlessGraphene(559), low: '0,-3', safeTie: '0,2', high: '2,0',
    p: 29 / 126, highRisk: 0.5, remoteClue: '40,-2', remoteMine: '40,-1', remoteSafe: '41,-2' },
  { world: 'growing nanotube', create: () => new EndlessCnt(46), low: '0,0', safeTie: '576,0', high: '720,72',
    p: 0.13303769401330376, highRisk: 0.8869179600886917, remoteClue: '216,0', remoteMine: '180,36', remoteSafe: '288,0' },
]

function riskBeforeShield(board: EndlessBoard) {
  const { graph, cells, keys, priors } = board.extractLocalSubgraph()
  const result = computeRiskMap(graph, cells, undefined, priors)
  expect(result.hasConflict).toBe(false)
  return new Map([...result.cellRisks].map(([id, risk]) => [keys[id], risk]))
}

describe.each(shieldWorlds)('$world optimal exploration shield', fixture => {
  function opened() {
    const board = fixture.create()
    expect(board.reveal(board.opening)).toBe(true)
    return board
  }

  it('auto-flags a mined tie for the minimum while preserving the reveal count and active phase', () => {
    const b = opened(), before = b.revealedCount, risks = riskBeforeShield(b)
    expect(Math.min(...risks.values())).toBeCloseTo(fixture.p, 12)
    expect(risks.get(fixture.low)).toBeCloseTo(fixture.p, 12)
    expect(risks.get(fixture.safeTie)).toBeCloseTo(fixture.p, 12)
    expect(b.reveal(fixture.low)).toBe(true)
    expect(b.status).toBe('playing')
    expect(b.explosionKey).toBeNull()
    expect(b.revealedCount).toBe(before)
    expect(b.view(fixture.low)).toEqual({ state: 'flagged' })
    expect(b.shieldCount).toBe(1)
    expect(b.lastShield?.key).toBe(fixture.low)
    expect(b.lastShield?.risk).toBeCloseTo(fixture.p, 12)
    expect(b.reveal(fixture.low)).toBe(false)
    expect(b.shieldCount).toBe(1)
    expect(b.lastShield).toBeNull()
  })

  it('opens a safe tied guess normally', () => {
    const b = opened()
    expect(b.reveal(fixture.safeTie)).toBe(true)
    expect(b.view(fixture.safeTie).state).toBe('revealed')
    expect(b.shieldCount).toBe(0)
    expect(b.lastShield).toBeNull()
  })

  it('detonates a minimum-risk mine when an independent clue offers a safe move', () => {
    const b = opened()
    expect(b.reveal(fixture.remoteClue)).toBe(true)
    expect(b.toggleFlag(fixture.remoteMine)).toBe(true)
    const risks = riskBeforeShield(b)
    expect(risks.get(fixture.remoteSafe)).toBe(0)
    expect(risks.get(fixture.low)).toBeCloseTo(fixture.p, 12)
    expect(b.reveal(fixture.low)).toBe(true)
    expect(b.status).toBe('lost')
    expect(b.explosionKey).toBe(fixture.low)
    expect(b.shieldCount).toBe(0)
  })

  it('detonates a higher-risk frontier mine when all exact risks are positive', () => {
    const b = opened(), risks = riskBeforeShield(b)
    expect(Math.min(...risks.values())).toBeCloseTo(fixture.p, 12)
    expect(risks.get(fixture.high)).toBeCloseTo(fixture.highRisk, 12)
    expect(b.reveal(fixture.high)).toBe(true)
    expect(b.explosionKey).toBe(fixture.high)
    expect(b.shieldCount).toBe(0)
  })

  it('detonates a mine outside the frontier even when no certain safe move exists', () => {
    const b = opened()
    expect(riskBeforeShield(b).has(fixture.remoteMine)).toBe(false)
    expect(b.reveal(fixture.remoteMine)).toBe(true)
    expect(b.explosionKey).toBe(fixture.remoteMine)
    expect(b.shieldCount).toBe(0)
  })

  it('keeps autonomous guesses subject to ordinary mine loss', () => {
    const b = opened()
    expect(b.applyDeduction('reveal', [fixture.low])).toBe(true)
    expect(b.explosionKey).toBe(fixture.low)
    expect(b.shieldCount).toBe(0)
  })

  it('detonates an incorrectly flagged chord through the ordinary reveal rules', () => {
    const b = opened()
    expect(b.reveal(fixture.remoteClue)).toBe(true)
    expect(b.toggleFlag(fixture.remoteSafe)).toBe(true)
    expect(b.reveal(fixture.remoteClue)).toBe(true)
    expect(b.explosionKey).toBe(fixture.remoteMine)
    expect(b.shieldCount).toBe(0)
    expect(b.lastShield).toBeNull()
  })

  it('withholds protection when a contradictory clue invalidates the public position', () => {
    const b = opened()
    b.reveal(fixture.remoteClue)
    b.toggleFlag(fixture.remoteMine)
    b.toggleFlag(fixture.remoteSafe)
    const { graph, cells } = b.extractLocalSubgraph()
    expect(computeRiskMap(graph, cells).hasConflict).toBe(true)
    expect(b.reveal(fixture.low)).toBe(true)
    expect(b.explosionKey).toBe(fixture.low)
    expect(b.shieldCount).toBe(0)
  })
})

it('keeps endless evidence attached to world coordinates across a session refresh', () => {
  const session = new EndlessSession('endless-graphene', 43, 12, 0)
  session.board.reveal(session.board.opening)
  session.refresh()
  session.riskMap()
  expect(session.evidenceAt?.('-1,2')).toMatchObject({ source: 'component', mineSolutions: 1n, totalSolutions: 10n })
  session.board.toggleFlag('-1,2')
  session.refresh()
  session.riskMap()
  expect(session.evidenceAt('-1,2')).toBeUndefined()
})

const specimens = [
  { id: 'c20', v: 20, e: 30, f: 12, chi: 2, rings: [0, 12, 0, 0, 0] },
  { id: 'c80', v: 80, e: 120, f: 42, chi: 2, rings: [0, 12, 30, 0, 0] },
  { id: 'c180', v: 180, e: 270, f: 92, chi: 2, rings: [0, 12, 80, 0, 0] },
  { id: 'c320', v: 320, e: 480, f: 162, chi: 2, rings: [0, 12, 150, 0, 0] },
  { id: 'c70', v: 70, e: 105, f: 37, chi: 2, rings: [0, 12, 25, 0, 0] },
  { id: 'c48', v: 48, e: 72, f: 26, chi: 2, rings: [12, 0, 8, 0, 6] },
  { id: 'nanocone', v: 125, e: 175, f: 51, chi: 1, rings: [0, 1, 50, 0, 0] },
  { id: 'biphenylene', v: 156, e: 220, f: 65, chi: 1, rings: [25, 0, 20, 0, 20] },
  { id: 'saddle', v: 112, e: 140, f: 29, chi: 1, rings: [0, 0, 0, 29, 0] },
  { id: 'torus', v: 224, e: 336, f: 112, chi: 0, rings: [0, 0, 112, 0, 0] },
] as const

const ringKinds = ['square', 'pentagon', 'hexagon', 'heptagon', 'octagon'] as const
const positionKey = (p: Vec3) => [p.x, p.y, p.z].map(n => Math.round(n * 1e8)).join(',')
const length = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)

function atlasIncidence(mesh: TopologyMesh) {
  const ids = new Map(mesh.atoms.map((p, i) => [p, i]))
  const sides = new Map<string, { face: number; sign: number }[]>()
  const edgeKey = (a: number, b: number) => [Math.min(a, b), Math.max(a, b)].join(',')
  for (const face of mesh.faces) {
    face.vertices.forEach((p, i, points) => {
      const a = ids.get(p)!, b = ids.get(points[(i + 1) % points.length])!
      expect(a).toBeDefined()
      expect(b).toBeDefined()
      const key = edgeKey(a, b)
      sides.set(key, [...sides.get(key) ?? [], { face: face.id, sign: a < b ? 1 : -1 }])
    })
  }
  return { ids, sides, edgeKey }
}

function atlasShells(mesh: TopologyMesh, center: number) {
  let layer = [center]
  const visited = new Set(layer), sizes: number[] = []
  while (layer.length) {
    sizes.push(layer.length)
    const next = new Set(layer.flatMap(i => mesh.faces[i].neighbors).filter(i => !visited.has(i)))
    layer = [...next]
    layer.forEach(i => visited.add(i))
  }
  return sizes
}

describe.each(specimens)('carbon atlas $id', ({ id, v, e, f, chi, rings }) => {
  it('reconstructs its Euler characteristic, face census and shared-edge graph', () => {
    expect(topologyPresets).toHaveProperty(id)
    const mesh = topologyPresets[id].create()
    expect([mesh.atoms.length, mesh.edges.length, mesh.faces.length]).toEqual([v, e, f])
    expect(v - e + f).toBe(chi)
    expect(mesh.meta).toMatchObject({ id, eulerChi: chi })
    expect(ringKinds.map(kind => mesh.faces.filter(face => face.kind === kind).length)).toEqual(rings)
    const { ids, sides, edgeKey } = atlasIncidence(mesh)
    expect(sides.size).toBe(e)
    const listed = new Set<string>(), boundary = new Set<number>(), rimFaces = new Set<number>()
    const adjacent = mesh.faces.map(() => new Set<number>()), degree = mesh.atoms.map(() => 0)
    let rimBonds = 0
    for (const [a, b] of mesh.edges) {
      const u = ids.get(a)!, w = ids.get(b)!, edge = edgeKey(u, w)
      expect(length(a, b)).toBeGreaterThan(1e-5)
      expect(listed.has(edge)).toBe(false)
      listed.add(edge)
      const owners = sides.get(edge)!
      expect([1, 2]).toContain(owners.length)
      degree[u]++
      degree[w]++
      if (owners.length === 1) {
        rimFaces.add(owners[0].face)
        boundary.add(u)
        boundary.add(w)
        rimBonds++
      } else {
        const [left, right] = owners
        adjacent[left.face].add(right.face)
        adjacent[right.face].add(left.face)
      }
    }
    expect(rimBonds).toBe(mesh.meta.boundaryEdges)
    if (chi !== 1) expect(rimBonds).toBe(0)
    for (const [atom, d] of degree.entries()) {
      expect(boundary.has(atom) ? d === 2 || d === 3 : d === 3).toBe(true)
    }
    for (const [i, face] of mesh.faces.entries()) {
      expect(face.id).toBe(i)
      expect(ringKinds[face.vertices.length - 4]).toBe(face.kind)
      expect(new Set(face.vertices).size).toBe(face.vertices.length)
      expect(Math.hypot(face.normal.x, face.normal.y, face.normal.z)).toBeCloseTo(1, 9)
      expect(new Set(face.neighbors)).toEqual(adjacent[i])
      expect(face.neighbors).toHaveLength(adjacent[i].size)
      if (!rimFaces.has(i)) expect(face.neighbors).toHaveLength(face.vertices.length)
      const { center, normal } = face
      if (chi === 2) expect(center.x * normal.x + center.y * normal.y + center.z * normal.z).toBeGreaterThan(0)
      face.vertices.forEach((p, j, points) => {
        const q = points[(j + 1) % points.length]
        const ax = p.x - center.x, ay = p.y - center.y, az = p.z - center.z
        const bx = q.x - center.x, by = q.y - center.y, bz = q.z - center.z
        expect((ay * bz - az * by) * normal.x + (az * bx - ax * bz) * normal.y
          + (ax * by - ay * bx) * normal.z).toBeGreaterThan(1e-8)
      })
    }
    expect(atlasShells(mesh, 0).reduce((a, b) => a + b, 0)).toBe(f)
  })

  it('generates protected no-guess openings and solves them again from public clues', () => {
    expect(topologyPresets).toHaveProperty(id)
    const preset = topologyPresets[id], graph = preset.create().faces.map(face => face.neighbors)
    for (const [seed, level] of [[17, 'light'], [31, 'standard'], [43, 'hard']] as const) {
      const { mines, meta } = generateMines(graph, preset.mines[level], preset.opening, seed, 'no-guess')
      expect(meta.verifiedNoGuess).toBe(true)
      expect(mines.size).toBe(preset.mines[level])
      expect([preset.opening, ...graph[preset.opening]].every(i => !mines.has(i))).toBe(true)
      expect(solveBoard(graph, mines, preset.opening).solved).toBe(true)
    }
  })
})

it.each([[1, 'c20'], [2, 'c80'], [3, 'c180'], [4, 'c320']] as const)(
  'gives each frequency-%i primal triangle one carbon atom in precisely its three dual faces', (k, id) => {
    const primal = subdivideIcosahedron(k), mesh = topologyPresets[id].create()
    const atomIds = new Map(mesh.atoms.map((p, i) => [p, i])), incidence = mesh.atoms.map(() => [] as number[])
    const support = mesh.faces[0].vertices[0], axis = primal.vertices[0]
    const commonDistance = support.x * axis.x + support.y * axis.y + support.z * axis.z
    mesh.faces.forEach((face, i) => {
      const v = primal.vertices[i]
      face.vertices.forEach(p => {
        incidence[atomIds.get(p)!].push(i)
        expect(p.x * v.x + p.y * v.y + p.z * v.z).toBeCloseTo(commonDistance, 11)
      })
    })
    for (const [i, triangle] of primal.triangles.entries()) expect(new Set(incidence[i])).toEqual(new Set(triangle))
  },
)

it('indexes all fifteen finite presets and both endless families with scientific gallery descriptions', () => {
  expect(ATLAS_CATALOG).toHaveLength(17)
  expect(new Set(ATLAS_CATALOG.map(e => e.id))).toEqual(new Set([...Object.keys(topologyPresets), 'endless-graphene', 'endless-cnt']))
  expect(new Set(ATLAS_CATALOG.map(e => e.category))).toEqual(new Set(['cage', 'exotic', 'manifold', 'endless']))
  expect(ATLAS_CATALOG.filter(e => e.supportsUnroll).map(e => e.id).sort()).toEqual(['mobius', 'nanotube'])
  for (const entry of ATLAS_CATALOG) {
    expect(entry.name && entry.formulaSymbol && entry.ringSystem && entry.summary).toBeTruthy()
    expect(['真实制备', '理论预测', '数学奇观']).toContain(entry.provenance)
    if (entry.id !== 'endless-graphene' && entry.id !== 'endless-cnt') {
      expect(entry.chi).toBe(topologyPresets[entry.id].create().meta.eulerChi)
    }
  }
})

it('preserves the fivefold axis and mirror equator of rugby-ball C70', () => {
  const mesh = topologyPresets.c70.create(), coords = new Set(mesh.atoms.map(positionKey))
  const turn = 2 * Math.PI / 5, c = Math.cos(turn), s = Math.sin(turn)
  for (const { x, y, z } of mesh.atoms) {
    expect(coords.has(positionKey({ x, y: -y, z }))).toBe(true)
    expect(coords.has(positionKey({ x: c * x - s * z, y, z: s * x + c * z }))).toBe(true)
  }
  expect(mesh.atoms.filter(p => Math.abs(p.y) < 1e-9)).toHaveLength(10)
  expect(mesh.edges.filter(([a, b]) => Math.abs(a.y) + Math.abs(b.y) < 1e-9)).toHaveLength(5)
  const lengths = mesh.edges.map(([a, b]) => length(a, b))
  expect(Math.max(...lengths) - Math.min(...lengths)).toBeLessThan(1e-12)
  expect(Math.max(...mesh.atoms.map(p => p.y))).toBeGreaterThan(Math.max(...mesh.atoms.map(p => Math.hypot(p.x, p.z))))
})

it('uses the exact normalized permutations and shortest bonds of the 4–6–8 Archimedean cage', () => {
  const mesh = topologyPresets.c48.create(), c = Math.sqrt(2)
  const raw = [1, 1 + c, 1 + 2 * c], radius = Math.hypot(...raw)
  for (const p of mesh.atoms) {
    const scaled = [p.x, p.y, p.z].map(n => Math.abs(n) * radius).sort((a, b) => a - b)
    scaled.forEach((n, i) => expect(n).toBeCloseTo(raw[i], 11))
  }
  expect(new Set(mesh.atoms.map(positionKey)).size).toBe(48)
  for (const [a, b] of mesh.edges) expect(length(a, b)).toBeCloseTo(2 / radius, 11)
})

it('rolls four hexagonal shells through a five-sixths sector into a single-apex cone', () => {
  const mesh = topologyPresets.nanocone.create(), tip = mesh.faces.find(f => f.kind === 'pentagon')!
  expect(atlasShells(mesh, tip.id)).toEqual([1, 5, 10, 15, 20])
  expect(tip.neighbors).toHaveLength(5)
  const distances = mesh.atoms.map(p => ({ r: Math.hypot(p.x, p.z), y: p.y })).sort((a, b) => a.r - b.r)
  const first = distances[0], last = distances.at(-1)!
  const dr = last.r - first.r, dh = first.y - last.y
  expect(dr / Math.hypot(dr, dh)).toBeCloseTo(5 / 6, 11)
  for (const p of distances) expect((p.r - first.r) * dh).toBeCloseTo((first.y - p.y) * dr, 11)
})

it('retains unit bonds through every cell and row of planar biphenylene', () => {
  const mesh = topologyPresets.biphenylene.create()
  for (const [a, b] of mesh.edges) expect(length(a, b)).toBeCloseTo(1, 12)
  expect(mesh.faces.every(f => f.normal.z > 0.99999 && f.vertices.every(p => p.z === 0))).toBe(true)
})

it('lifts two Poincaré shells of heptagons into the three-lobed saddle', () => {
  const mesh = topologyPresets.saddle.create()
  const central = mesh.faces.find(f => Math.hypot(f.center.x, f.center.y) < 1e-9)!
  expect(atlasShells(mesh, central.id)).toEqual([1, 7, 21])
  const hyperbolicLengths = mesh.edges.map(([a, b]) => {
    const delta2 = (a.x - b.x) ** 2 + (a.y - b.y) ** 2
    return Math.acosh(1 + 2 * delta2 / ((1 - a.x * a.x - a.y * a.y) * (1 - b.x * b.x - b.y * b.y)))
  })
  expect(Math.max(...hyperbolicLengths) - Math.min(...hyperbolicLengths)).toBeLessThan(1e-10)
  for (const { x, y, z } of mesh.atoms) {
    expect(Math.hypot(x, y)).toBeLessThan(1)
    expect(z).toBeCloseTo(0.34 * (x * x + y * y) * Math.cos(3 * Math.atan2(y, x)), 12)
  }
})

it('transports torus ring windings across both periodic seams', () => {
  const mesh = topologyPresets.torus.create(), { sides } = atlasIncidence(mesh)
  expect(mesh.faces.every(f => f.neighbors.length === 6)).toBe(true)
  for (let row = 0; row < 8; row++) {
    const across = mesh.faces[13 * 8 + row].neighbors.filter(i => i < 8)
    const expected = [row, (row + 1) % 8]
    expect(new Set(across)).toEqual(new Set(expected))
  }
  const neighbors = mesh.faces.map(() => [] as [number, number][])
  for (const [a, b] of sides.values()) {
    const relative = -a.sign * b.sign
    neighbors[a.face].push([b.face, relative])
    neighbors[b.face].push([a.face, relative])
  }
  const queue = [0], signs = new Map([[0, 1]])
  let orientable = true
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const face = queue[cursor]
    for (const [next, relative] of neighbors[face]) {
      const transported = signs.get(face)! * relative
      if (!signs.has(next)) { signs.set(next, transported); queue.push(next) }
      else if (signs.get(next) !== transported) orientable = false
    }
  }
  expect(signs.size).toBe(112)
  expect(orientable).toBe(true)
  for (const { x, y, z } of mesh.atoms) expect(Math.hypot(Math.hypot(x, z) - 0.78, y)).toBeCloseTo(0.33, 11)
})

function cutCopies(mesh: TopologyMesh) {
  const copies = new Map<Vec3, Set<Vec3>>()
  mesh.faces.forEach((face, id) => face.vertices.forEach((atom, corner) => {
    const points = copies.get(atom) ?? new Set<Vec3>()
    points.add(mesh.flatFaces![id].vertices[corner])
    copies.set(atom, points)
  }))
  return [...copies.values()].filter(points => points.size > 1).map(points => [...points].sort((a, b) => a.x - b.x))
}

describe('Stage 2E finite surface development', () => {
  it('develops all 52 CNTs to regular, centered planar honeycombs without stretching a cut ring', () => {
    for (const { n, m } of legalChiralVectors) {
      const mesh = createNanotube(n, m)
      expect(mesh.flatAtoms).toHaveLength(mesh.atoms.length)
      expect(mesh.flatFaces).toHaveLength(mesh.faces.length)
      const points = mesh.flatFaces!.flatMap(face => face.vertices)
      for (const axis of ['x', 'y'] as const) {
        expect(Math.max(...points.map(p => p[axis])) + Math.min(...points.map(p => p[axis]))).toBeCloseTo(0, 9)
      }
      const lengths = mesh.flatFaces!.flatMap(face => {
        expect(face.normal.z).toBe(1)
        return face.vertices.map((p, i, vertices) => {
          expect(p.z).toBe(0)
          const q = vertices[(i + 1) % vertices.length]
          return Math.hypot(q.x - p.x, q.y - p.y)
        })
      })
      expect(Math.min(...lengths)).toBeGreaterThan(0)
      expect(Math.max(...lengths)).toBeCloseTo(Math.min(...lengths), 9)
    }
  })

  it('marks both copies of every CNT cut bond and spans exactly one periodic translation with the ruler', () => {
    for (const { n, m } of legalChiralVectors) {
      const mesh = createNanotube(n, m)
      expect(mesh.chiralVector).toBeDefined()
      const [a, b] = mesh.chiralVector!
      const copies = cutCopies(mesh)
      expect(copies.length).toBeGreaterThan(1)
      expect(b.y).toBe(a.y)
      const seamPoints = new Set(mesh.seamEdges!.flat())
      for (const [left, right] of copies) {
        expect(right.x - left.x).toBeCloseTo(b.x - a.x, 9)
        expect(right.y).toBeCloseTo(left.y, 9)
        expect(seamPoints.has(left) && seamPoints.has(right)).toBe(true)
      }
    }
  })

  it('unsews a Möbius seam into two reflected banks with opposite gluing arrows and unchanged ring adjacency', () => {
    const mesh = topologyPresets.mobius.create()
    expect(mesh.flatFaces).toHaveLength(84)
    const copies = cutCopies(mesh)
    expect(copies.length).toBeGreaterThan(2)
    const width = copies[0][1].x - copies[0][0].x
    for (const [left, right] of copies) {
      expect(right.x - left.x).toBeCloseTo(width, 10)
      expect(right.y).toBeCloseTo(-left.y, 10)
    }
    const [[a, b], [c, d]] = mesh.gluingArrows!
    expect(a.x).toBe(b.x)
    expect(c.x).toBe(d.x)
    expect((b.y - a.y) * (d.y - c.y)).toBeLessThan(0)
    const rim = mesh.flatFaces![0]
    expect(mesh.faces[0].neighbors.some(id => mesh.flatFaces![id].center.x - rim.center.x > width * .8)).toBe(true)
    expect(mesh.seamEdges!.length).toBeGreaterThan(2)
  })
})

describe('playable embeddings', () => {
  type Point = [number, number, number]
  const square: Point[] = [[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]]
  const diamond: Point[] = [[0, -1, 0], [1, 0, 0], [0, 1, 0], [-1, 0, 0]]
  function patch(points: Point[], rings = [points.map((_, i) => i)]) {
    return ringMesh({ id: 'graphene', surface: 'plane', doubleSided: true }, points, rings,
      ([x, y, z]) => ({ x, y, z }))
  }
  function twoPatches(first: Point[], second: Point[]) {
    return patch([...first, ...second], [first.map((_, i) => i), second.map((_, i) => first.length + i)])
  }

  it('counts centroid triangles and keeps the source mesh for the generator', () => {
    const mesh = topologyPresets.mobius.create()
    const report = assertPlayableEmbedding(mesh)
    expect(report.triangles).toBe(504)
    expect(report.intersections).toBe(0)
    expect(report.triangleTests).toBeGreaterThan(0)
    expect(report.triangleTests).toBeLessThan(504 * 503 / 2)
    expect(checkedEmbedding(mesh)).toBe(mesh)
  })

  it('rejects a nonfinite atom, coincident logical atoms and a short bond', () => {
    const bad = patch(square)
    bad.atoms[0].x = Infinity
    expect(() => assertPlayableEmbedding(bad)).toThrow(/atom/i)
    for (const distance of [0, .01, .02]) {
      const pair = patch(square)
      pair.atoms.push({ ...pair.atoms[0], z: distance })
      expect(() => assertPlayableEmbedding(pair)).toThrow(/atom/i)
    }
    for (const distance of [.025, .03]) {
      const mesh = patch([[0, 0, 0], [distance, 0, 0], [1, 1, 0], [0, 1, 0]])
      expect(() => assertPlayableEmbedding(mesh)).toThrow(/edge|bond/i)
    }
  })

  it('checks the area, near-reversal at a corner, and a fan that winds twice', () => {
    const thin = patch([[0, 0, 0], [1, 0, 0], [1.4, .00005, 0], [.4, .00005, 0]])
    expect(() => assertPlayableEmbedding(thin)).toThrow(/area/i)
    const folded = patch([[0, 0, 0], [1, 0, 0], [.1, .04, 0], [0, .4, 0]])
    expect(() => assertPlayableEmbedding(folded)).toThrow(/fold|corner/i)
    const star = patch(Array.from({ length: 5 }, (_, i) =>
      [Math.cos(i * 4 * Math.PI / 5), Math.sin(i * 4 * Math.PI / 5), 0] as Point))
    expect(() => assertPlayableEmbedding(star)).toThrow(/fan|winding/i)
  })

  it('checks the stored rendering center and normal against their polygon', () => {
    const offCenter = patch(square)
    offCenter.faces[0].center.z = 1
    expect(() => assertPlayableEmbedding(offCenter)).toThrow(/cent(er|roid)/i)
    const sideways = patch(square)
    sideways.faces[0].normal = { x: 1, y: 0, z: 0 }
    expect(() => assertPlayableEmbedding(sideways)).toThrow(/normal/i)
  })

  it('detects globally inward cage normals with locally consistent winding', () => {
    const mesh = topologyPresets.c60.create()
    for (const f of mesh.faces) {
      f.vertices.reverse()
      f.normal = { x: -f.normal.x, y: -f.normal.y, z: -f.normal.z }
    }
    expect(() => assertPlayableEmbedding(mesh)).toThrow(/outward|inward/i)
  })

  it('checks seam-relative folding and detects a reversed face on an orientable sheet', () => {
    const points: Point[] = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [1, -1, 0], [0, -1, 0]]
    const inconsistent = patch(points, [[0, 1, 2, 3], [0, 1, 4, 5]])
    expect(() => assertPlayableEmbedding(inconsistent)).toThrow(/winding/i)
    points[4] = [1, .8, .1]
    points[5] = [0, .8, .1]
    const folded = patch(points, [[0, 1, 2, 3], [1, 0, 5, 4]])
    expect(() => assertPlayableEmbedding(folded)).toThrow(/fold|dihedral/i)
  })

  it('rejects nonincident 3D crossing and contact, and coplanar overlap and contact', () => {
    const contacts: Point[][] = [
      [[.4, -.5, -.5], [.4, .5, -.5], [.4, .5, .5], [.4, -.5, .5]],
      [[0, -.4, 0], [0, .4, .5], [0, 0, 1], [0, -.8, .5]],
      [[-.3, .2, 0], [.3, .2, 0], [.3, .6, 0], [-.3, .6, 0]],
      [[1, .35, 0], [1.6, -.15, 0], [2.2, .35, 0], [1.6, .85, 0]],
    ]
    for (const contact of contacts) {
      expect(() => assertPlayableEmbedding(twoPatches(square, contact))).toThrow(/intersect/i)
    }
  })

  it('tests unshared triangles even when their parent faces share a bond', () => {
    const mesh = patch([[-1, 0, 0], [1, 0, 0], [1, 3, 0], [-1, 3, 0], [-1, 2, 8.5], [1, 2, -.5]],
      [[0, 1, 2, 3], [1, 0, 4, 5]])
    expect(mesh.faces[0].neighbors).toEqual([1])
    expect(() => assertPlayableEmbedding(mesh)).toThrow(/intersect/i)
  })

  it('separates coplanar triangles and plane-intersection intervals despite overlapping bounds', () => {
    const separated: Point[][] = [
      [[.7, .7, 0], [1.1, .7, 0], [1.1, 1.1, 0], [.7, 1.1, 0]],
      [[.7, .7, -.7], [.7, 1.1, -.7], [.7, 1.1, .7], [.7, .7, .7]],
    ]
    for (const other of separated) expect(assertPlayableEmbedding(twoPatches(diamond, other)).intersections).toBe(0)
  })

  it('rejects two nearly coincident outgoing bonds even when their faces only share an atom', () => {
    const mesh = patch([[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [2, 0, .06], [2, -2, .06], [0, -2, 0]],
      [[0, 1, 2, 3], [0, 4, 5, 6]])
    expect(mesh.faces[0].neighbors).toEqual([])
    expect(() => assertPlayableEmbedding(mesh)).toThrow(/fold|angle/i)
  })

  it('rejects a concave cycle whose stored centroid lies outside its fan kernel', () => {
    const mesh = patch([[0, 0, 0], [2, 0, 0], [.8, .4, 0], [0, 2, 0]])
    expect(() => assertPlayableEmbedding(mesh)).toThrow(/fan/i)
  })

  it('keeps local intersection tolerances independent of a distant patch', () => {
    const points = [[0, 0], [0, .5], [1e14, 0]].flatMap(([offset, height]) =>
      square.map(([x, y]): Point => [x + offset, y, height]))
    const mesh = patch(points, [[0, 1, 2, 3], [4, 5, 6, 7], [8, 9, 10, 11]])
    expect(assertPlayableEmbedding(mesh).intersections).toBe(0)
  })
})

function swPatch() {
  const h = Math.sqrt(3) / 2
  const xy = [[-.5, 0], [.5, 0], [-1, h], [1, h], [1, -h], [-1, -h], [.5, 2 * h], [-.5, 2 * h],
    [-.5, -2 * h], [.5, -2 * h], [-2, h], [-2.5, 0], [-2, -h], [2, -h], [2.5, 0], [2, h]]
  return ringMesh({ id: 'graphene', surface: 'plane', doubleSided: true }, xy,
    [[2, 0, 1, 3, 6, 7], [4, 1, 0, 5, 8, 9], [5, 0, 2, 10, 11, 12], [3, 1, 4, 13, 14, 15]],
    ([x, y]) => vec(.2 * x, .2 * y, 0))
}

function swCycles(mesh: TopologyMesh) {
  const ids = new Map(mesh.atoms.map((p, i) => [p, i]))
  return mesh.faces.map(f => f.vertices.map(p => ids.get(p)!))
}

describe('Stone–Wales rotations', () => {
  it('reconnects all four face cycles and preserves both the boundary and the atom degrees', () => {
    const mesh = swPatch(), source = JSON.stringify(mesh)
    expect(supportsStoneWales(mesh)).toBe(true)
    const changed = applyStoneWales(mesh, 1, 13)
    expect(swCycles(changed)).toEqual([[2, 0, 3, 6, 7], [4, 1, 5, 8, 9],
      [5, 1, 0, 2, 10, 11, 12], [3, 0, 1, 4, 13, 14, 15]])
    expect(changed.faces.map(f => f.kind)).toEqual(['pentagon', 'pentagon', 'heptagon', 'heptagon'])
    expect(changed.meta.stoneWalesSteps).toBe(1)
    expect(changed.faces[0].neighbors).not.toContain(1)
    expect(changed.faces[2].neighbors).toContain(3)
    expect(changed.meta.boundaryEdges).toBe(mesh.meta.boundaryEdges)
    expect(changed.meta.eulerChi).toBe(1)
    const degrees = (m: TopologyMesh) => m.atoms.map(p => m.edges.filter(e => e.includes(p)).length)
    expect(degrees(changed)).toEqual(degrees(mesh))
    expect(changed.atoms[0].y).toBeGreaterThan(0)
    expect(changed.atoms[1].y).toBeLessThan(0)
    expect(changed.atoms[1].z * changed.atoms[0].z).toBeLessThan(0)
    expect(JSON.stringify(mesh)).toBe(source)
  })

  it('forms exactly two pentagons and two heptagons per requested step in a clean graphene patch', () => {
    const mesh = topologyPresets.graphene.create()
    let previous: number[] = []
    for (const count of [0, 1, 3, 5]) {
      const changed = applyStoneWales(mesh, count, 27)
      const pentagons = changed.faces.filter(f => f.kind === 'pentagon').map(f => f.id)
      expect(changed.meta.stoneWalesSteps ?? 0).toBe(count)
      expect(pentagons).toHaveLength(count * 2)
      expect(changed.faces.filter(f => f.kind === 'heptagon')).toHaveLength(count * 2)
      expect(pentagons).toEqual(expect.arrayContaining(previous))
      expect(changed.atoms).toHaveLength(mesh.atoms.length)
      expect(changed.edges).toHaveLength(mesh.edges.length)
      expect(changed.faces).toHaveLength(mesh.faces.length)
      previous = pentagons
    }
    expect(applyStoneWales(mesh, 3, 27)).toEqual(applyStoneWales(mesh, 3, 27))
    expect(swCycles(applyStoneWales(mesh, 1, 1))).not.toEqual(swCycles(applyStoneWales(mesh, 1, 2)))
  })

  it('rejects a patch with no internal bond and rejects impossible counts without a partial mutation', () => {
    const mesh = swPatch(), source = JSON.stringify(mesh)
    const single = ringMesh(mesh.meta, mesh.faces[0].vertices, [[0, 1, 2, 3, 4, 5]], p => p)
    expect(supportsStoneWales(single)).toBe(false)
    expect(() => applyStoneWales(single, 1, 1)).toThrow()
    expect(() => applyStoneWales(mesh, 2, 1)).toThrow()
    expect(() => applyStoneWales(mesh, -1, 1)).toThrow()
    expect(() => applyStoneWales(mesh, 1.5, 1)).toThrow()
    expect(JSON.stringify(mesh)).toBe(source)
  })

  it('discards a rotation that would hit a second sheet and tries the next bond', () => {
    const first = swPatch(), patch = swCycles(first), n = first.atoms.length
    const shield = (lowerY: number) => ringMesh(first.meta,
      [...first.atoms, ...[[-.08, lowerY], [.08, lowerY], [.08, .14], [-.08, .14]].map(([x, y]) => vec(x, y, .032))],
      [...patch, [n, n + 1, n + 2, n + 3]], p => p)
    // The upper half blocks the first handedness. Blocking both halves
    // rules out this bond entirely and forces a redraw in the second patch.
    expect(applyStoneWales(shield(.02), 1, () => 0).atoms[0].y).toBeLessThan(0)
    const protectedPatch = shield(-.14)
    expect(supportsStoneWales(protectedPatch)).toBe(false)
    expect(() => applyStoneWales(protectedPatch, 1, () => 0)).toThrow()
    const offset = protectedPatch.atoms.length
    const combined = ringMesh(first.meta, [...protectedPatch.atoms, ...first.atoms.map(p => vec(p.x + 2, p.y, p.z))],
      [...swCycles(protectedPatch), ...patch.map(ring => ring.map(i => i + offset))], p => p)
    const actual = applyStoneWales(combined, 1, () => 0)
    expect(swCycles(actual).slice(0, 5)).toEqual(swCycles(protectedPatch))
    expect(actual.faces.slice(5).map(f => f.vertices.length)).toEqual([5, 5, 7, 7])
    expect(actual.atoms.slice(0, offset)).toEqual(protectedPatch.atoms)
  })

  it('gates the unchanged embedding and retains its seam development at zero rotations', () => {
    const mesh = topologyPresets.nanotube.create()
    expect(applyStoneWales(mesh, 0, 5)).toBe(mesh)
    mesh.atoms[0].x = Number.NaN
    expect(() => applyStoneWales(mesh, 0, 5)).toThrow()
  })

  it('recesses the dark torus core beneath every changed fan including its panel stroke', () => {
    const mesh = applyStoneWales(topologyPresets.torus.create(), 5, 3)
    const minor = (p: { x: number; y: number; z: number }) => Math.hypot(Math.hypot(p.x, p.z) - .78, p.y)
    const points = mesh.faces.flatMap(f => [f.center, ...f.vertices.map((a, i) => {
      const b = f.vertices[(i + 1) % f.vertices.length]
      return vec((a.x + b.x + f.center.x) / 3, (a.y + b.y + f.center.y) / 3, (a.z + b.z + f.center.z) / 3)
    })])
    expect(mesh.meta.innerCoreRadius).toBeGreaterThan(0)
    expect(mesh.meta.innerCoreRadius! + .05).toBeLessThan(Math.min(...points.map(minor)))
  })

  it('makes five distinct rotations on the small truncated tetrahedron', () => {
    const base = generateConway('tT'), prefix = new Set<string>()
    for (let i = 0; i <= 5; i++) {
      const mesh = applyStoneWales(base, i, 27)
      const adjacency = mesh.faces.map(f => [...f.neighbors].sort((a, b) => a - b))
      prefix.add(JSON.stringify(adjacency))
    }
    expect(prefix.size).toBe(6)
  })

  it.each(['nanotube', 'c20', 'c60', 'c240', 'nanocone', 'torus'] as const)('rotates a legal bond on %s', id => {
    const original = topologyPresets[id].create(), changed = applyStoneWales(original, 1, 31)
    expect(supportsStoneWales(original)).toBe(true)
    expect(changed.faces.filter((f, i) => f.kind !== original.faces[i].kind)).toHaveLength(4)
    expect(changed.meta.eulerChi).toBe(original.meta.eulerChi)
    expect(changed.meta.boundaryEdges).toBe(original.meta.boundaryEdges)
    if (id === 'nanotube') {
      expect(changed.unroll).toBeUndefined()
      expect(changed.flatFaces).toBeUndefined()
      expect(original.unroll).toBeDefined()
    }
  })
})

function swPlayableEdges(mesh: TopologyMesh) {
  return new Set(mesh.faces.flatMap(f => f.neighbors.filter(n => f.id < n).map(n => f.id + ':' + n)))
}

describe('Stone–Wales short-cage paths', () => {
  it.each([['cT', 5], ['cdT', 21]] as const)('finds one geometric five-step path across all offered prefixes of %s', (recipe, seed) => {
    const base = generateConway(recipe), initial = JSON.stringify(base)
    const prefix = Array.from({ length: 6 }, (_, count) => applyStoneWales(base, count, seed))
    const boards = prefix.map(swPlayableEdges)
    expect(new Set(boards.map(edges => [...edges].sort().join('/'))).size).toBe(6)
    for (const [count, mesh] of prefix.entries()) {
      expect(assertPlayableEmbedding(mesh).intersections).toBe(0)
      expect(mesh.meta.stoneWalesSteps ?? 0).toBe(count)
      const prev = boards[count - 1], next = boards[count]
      if (count > 0) {
        expect([...prev].filter(e => !next.has(e))).toHaveLength(1)
        expect([...next].filter(e => !prev.has(e))).toHaveLength(1)
        const changes = mesh.faces.map((f, i) => f.vertices.length - prefix[count - 1].faces[i].vertices.length)
        expect(changes.filter(n => n !== 0).sort()).toEqual([-1, -1, 1, 1])
      }
    }
    for (const count of [1, 3, 5]) {
      expect(applyStoneWales(base, count, Mulberry32(seed))).toEqual(prefix[count])
    }
    expect(JSON.stringify(base)).toBe(initial)
  })

  it('still offers the longest shorter prefix when two isolated bonds admit only four playable boards', () => {
    const patch = swPatch(), offset = patch.atoms.length
    const rings = swCycles(patch)
    const atoms = [...patch.atoms, ...patch.atoms.map(p => vec(p.x + 2, p.y, p.z))]
    const base = ringMesh(patch.meta, atoms, [...rings, ...rings.map(r => r.map(i => i + offset))], p => p)
    const original = JSON.stringify(base)
    const trail = [0, 1, 2, 3].map(steps => applyStoneWales(base, steps, 3))
    expect(new Set(trail.map(m => [...swPlayableEdges(m)].sort().join('/'))).size).toBe(4)
    for (const mesh of trail) expect(assertPlayableEmbedding(mesh).intersections).toBe(0)
    expect(() => applyStoneWales(base, 4, 3)).toThrow(/4\/4/)
    expect(() => applyStoneWales(base, 5, 3)).toThrow(/4\/5/)
    expect(JSON.stringify(base)).toBe(original)
  })
})

describe('Stage 2F playable boards', () => {
  it.each(ATLAS_CATALOG)('validates the rendered geometry of atlas entry $id', ({ id }) => {
    const mesh = atlasSpecimen(id), report = assertPlayableEmbedding(mesh)
    expect(report.triangles).toBe(mesh.faces.reduce((sum, f) => sum + f.vertices.length, 0))
    expect(report.intersections).toBe(0)
    if (id === 'endless-graphene') expect(mesh.faces).toHaveLength(7)
    if (id === 'endless-cnt') expect(mesh.faces).toHaveLength(96)
  })

  function verifyMutation(base: TopologyMesh, changed: TopologyMesh, mineCount: number, opening: number) {
    expect(assertPlayableEmbedding(changed).intersections).toBe(0)
    expect([changed.atoms.length, changed.edges.length, changed.faces.length, changed.meta.eulerChi])
      .toEqual([base.atoms.length, base.edges.length, base.faces.length, base.meta.eulerChi])
    expect(changed.faces.some((face, i) => face.neighbors.some(n => !base.faces[i].neighbors.includes(n)))).toBe(true)
    const graph = changed.faces.map(f => f.neighbors)
    const { mines, meta } = generateMines(graph, mineCount, opening, 31, 'no-guess', 720, 'mixed')
    expect(meta.verifiedNoGuess).toBe(true)
    expect(solveBoard(graph, mines, opening).solved).toBe(true)
  }

  it.each(Object.entries(topologyPresets))('checks SW +1/+3/+5 and no-guess openings on %s', (_, preset) => {
    const base = preset.create()
    for (const steps of [1, 3, 5]) {
      const changed = applyStoneWales(base, steps, 27)
      verifyMutation(base, changed, preset.mines.standard, preset.opening)
    }
  })

  it.each(CONWAY_CLASSICS)('checks playable rotations of the trivalent Conway cage %s', recipe => {
    const base = generateConway(recipe)
    expect(supportsStoneWales(base)).toBe(true)
    for (const steps of [1, 3, 5]) {
      const changed = applyStoneWales(base, steps, 27)
      const { mines, opening } = conwayBoardParameters(changed, recipe)
      verifyMutation(base, changed, mines.standard, opening)
    }
  })

  it.each(CONWAY_RANDOM_RECIPES)('solves all three difficulties of %s and its SW +1 board', recipe => {
    const mesh = generateConway(recipe), { mines, opening } = conwayBoardParameters(mesh, recipe)
    expect(assertPlayableEmbedding(mesh).intersections).toBe(0)
    const graph = mesh.faces.map(f => f.neighbors)
    for (const [level, seed] of [['light', 17], ['standard', 31], ['hard', 43]] as const) {
      const layout = generateMines(graph, mines[level], opening, seed, 'no-guess', 720, 'mixed')
      expect(layout.meta.verifiedNoGuess).toBe(true)
      expect(solveBoard(graph, layout.mines, opening).solved).toBe(true)
    }
    const rotated = applyStoneWales(mesh, 1, 27), options = conwayBoardParameters(rotated, recipe)
    verifyMutation(mesh, rotated, options.mines.standard, options.opening)
  })

  it.each(legalChiralVectors)('validates the actual finite CNT ($n,$m) and its rotated sheet', ({ n, m }) => {
    const base = createNanotube(n, m)
    expect(assertPlayableEmbedding(new EndlessCnt(27, n, m).mesh).intersections).toBe(0)
    expect(assertPlayableEmbedding(base).intersections).toBe(0)
    const changed = applyStoneWales(base, 3, 27)
    expect(changed.unroll).toBeUndefined()
    verifyMutation(base, changed, nanotubeMines(changed.faces.length).standard, nanotubeOpening(changed))
  })
})

function conwayRingSizes(mesh: TopologyMesh) {
  const sizes: Record<number, number> = {}
  for (const face of mesh.faces) {
    const count = face.vertices.length
    sizes[count] = (sizes[count] ?? 0) + 1
  }
  return sizes
}

function conwayDegrees(mesh: TopologyMesh) {
  const degrees = new Map(mesh.atoms.map(atom => [atom, 0]))
  for (const [a, b] of mesh.edges) {
    degrees.set(a, degrees.get(a)! + 1)
    degrees.set(b, degrees.get(b)! + 1)
  }
  return [...degrees.values()].sort((a, b) => a - b)
}

function conwayFanSupport(mesh: TopologyMesh) {
  let minimum = Infinity
  for (const { center: c, vertices } of mesh.faces) {
    for (const [i, a] of vertices.entries()) {
      const b = vertices[(i + 1) % vertices.length]
      const ux = a.x - c.x, uy = a.y - c.y, uz = a.z - c.z
      const vx = b.x - c.x, vy = b.y - c.y, vz = b.z - c.z
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
      minimum = Math.min(minimum, Math.abs(c.x * nx + c.y * ny + c.z * nz) / Math.hypot(nx, ny, nz))
    }
  }
  return minimum
}

function conwayClosedAdjacency(mesh: TopologyMesh) {
  const atomId = new Map(mesh.atoms.map((point, id) => [point, id]))
  const arcs = new Map<number, number>()
  const numAtoms = mesh.atoms.length
  for (const face of mesh.faces) {
    for (let i = 0; i < face.vertices.length; i++) {
      const a = atomId.get(face.vertices[i]), b = atomId.get(face.vertices[(i + 1) % face.vertices.length])
      if (a === undefined || b === undefined || a === b || arcs.has(a * numAtoms + b)) return false
      arcs.set(a * numAtoms + b, face.id)
    }
  }
  if (arcs.size !== 2 * mesh.edges.length) return false
  return mesh.faces.every(face => {
    const across = face.vertices.map((p, i) => {
      const q = face.vertices[(i + 1) % face.vertices.length]
      return arcs.get(atomId.get(q)! * numAtoms + atomId.get(p)!)
    })
    return across.every(id => id !== undefined && id !== face.id && face.neighbors.includes(id))
      && new Set(across).size === face.neighbors.length && face.neighbors.length === face.vertices.length
  })
}

describe('Stage 2F Conway construction', () => {
  it.each([
    ['T', 4, 6, 4], ['C', 8, 12, 6], ['O', 6, 12, 8], ['D', 20, 30, 12], ['I', 12, 30, 20],
  ] as const)('builds the outward Platonic seed %s on the unit sphere', (seed, v, e, f) => {
    const { mesh, playable } = previewConwayRecipe(seed)
    expect([mesh.atoms.length, mesh.edges.length, mesh.faces.length]).toEqual([v, e, f])
    expect(mesh.meta).toMatchObject({ id: 'conway', surface: 'sphere', doubleSided: false, boundaryEdges: 0, eulerChi: 2 })
    expect(mesh.atoms.every(p => Math.abs(Math.hypot(p.x, p.y, p.z) - 1) < 1e-10)).toBe(true)
    expect(mesh.faces.every(({ center: p, normal: n }) => p.x * n.x + p.y * n.y + p.z * n.z > 0)).toBe(true)
    expect(conwayClosedAdjacency(mesh)).toBe(true)
    expect(assertPlayableEmbedding(mesh).intersections).toBe(0)
    expect(mesh.meta.innerCoreRadius).toBeCloseTo(conwayFanSupport(mesh) - 0.053, 10)
    expect(playable).toBe(f >= 8)
    if (f < 8) expect(() => generateConway(seed)).toThrow(/8/)
  })

  it('composes right to left and preserves vertex incidences in each operator', () => {
    const kisAmbo = generateConway('kaT'), amboKis = generateConway('akT')
    expect(conwayRingSizes(kisAmbo)).toEqual({ 3: 24 })
    expect(conwayRingSizes(amboKis)).toEqual({ 3: 16, 6: 4 })
    expect(conwayRingSizes(generateConway('dC'))).toEqual({ 3: 8 })
    expect(conwayRingSizes(generateConway('ddD'))).toEqual({ 5: 12 })
    const chamfer = generateConway('cO')
    expect(conwayRingSizes(chamfer)).toEqual({ 3: 8, 6: 12 })
    expect(conwayDegrees(chamfer)).toEqual([...Array(24).fill(3), ...Array(6).fill(4)])
    expect(conwayClosedAdjacency(kisAmbo) && conwayClosedAdjacency(amboKis) && conwayClosedAdjacency(chamfer)).toBe(true)
    for (const [recipe, degree] of [['kkT', 12], ['ckO', 8], ['kkI', 20]] as const) {
      const highValence = generateConway(recipe)
      expect(conwayDegrees(highValence).at(-1), recipe).toBe(degree)
      expect(assertPlayableEmbedding(highValence).intersections, recipe).toBe(0)
    }
  })

  it('resolves each classic formula to its real ring census and bonded neighbors', () => {
    const expected = [
      ['tT', 12, { 3: 4, 6: 4 }],
      ['tC', 24, { 3: 8, 8: 6 }],
      ['tO', 24, { 4: 6, 6: 8 }],
      ['taC', 48, { 4: 12, 6: 8, 8: 6 }],
      ['tcT', 48, { 3: 16, 6: 4, 12: 6 }],
      ['cD', 80, { 5: 12, 6: 30 }],
      ['ctC', 96, { 3: 8, 6: 36, 8: 6 }],
      ['tcO', 96, { 3: 24, 4: 6, 6: 8, 12: 12 }],
    ] as const
    expect(CONWAY_CLASSICS).toEqual(expected.map(([recipe]) => recipe))
    for (const [recipe, atoms, sizes] of expected) {
      const mesh = generateConway(recipe)
      expect(mesh.atoms.length, recipe).toBe(atoms)
      expect(mesh.edges.length, recipe).toBe(3 * atoms / 2)
      expect(conwayRingSizes(mesh), recipe).toEqual(sizes)
      expect(conwayDegrees(mesh).every(d => d === 3), recipe).toBe(true)
      expect(conwayClosedAdjacency(mesh), recipe).toBe(true)
      expect(assertPlayableEmbedding(mesh).intersections, recipe).toBe(0)
      expect(mesh.meta.innerCoreRadius, recipe).toBeCloseTo(conwayFanSupport(mesh) - 0.053, 10)
    }
  })

  it('rejects invalid symbols, oversized intermediate stages and unsupported output polygons', () => {
    for (const recipe of ['', 't', 'Tt', 'xC', 'TcC', 'a C', 'tZ']) expect(() => generateConway(recipe)).toThrow()
    expect(() => generateConway('cccI')).toThrow(/200/)
    // The first dual would produce 256 faces, even though the second restores 130.
    expect(() => generateConway('ddcccT')).toThrow(/200/)
    expect(() => generateConway('ttC')).toThrow(/12/)
    expect(() => generateConway('tttT')).toThrow(/12/)
  })

  it('reaches only geometry-checked trivalent cages across the entire seeded random population', () => {
    const rng1 = Mulberry32(47), rng2 = Mulberry32(47)
    expect(Array.from({ length: 20 }, () => randomConwayRecipe(rng1)))
      .toEqual(Array.from({ length: 20 }, () => randomConwayRecipe(rng2)))
    expect(new Set(CONWAY_RANDOM_RECIPES).size).toBe(CONWAY_RANDOM_RECIPES.length)
    expect(CONWAY_RANDOM_RECIPES.length).toBeGreaterThan(12)
    for (const [i, recipe] of CONWAY_RANDOM_RECIPES.entries()) {
      expect(randomConwayRecipe(() => (i + 0.5) / CONWAY_RANDOM_RECIPES.length)).toBe(recipe)
      const mesh = generateConway(recipe)
      expect(mesh.faces.length, recipe).toBeGreaterThanOrEqual(8)
      expect(mesh.faces.length, recipe).toBeLessThanOrEqual(200)
      expect(mesh.faces.every(face => face.vertices.length >= 3 && face.vertices.length <= 12), recipe).toBe(true)
      expect(mesh.atoms.every(p => Math.abs(Math.hypot(p.x, p.y, p.z) - 1) < 1e-10), recipe).toBe(true)
      expect(conwayDegrees(mesh).every(degree => degree === 3), recipe).toBe(true)
      expect(conwayClosedAdjacency(mesh), recipe).toBe(true)
      expect(assertPlayableEmbedding(mesh).intersections, recipe).toBe(0)
      expect(mesh.meta.innerCoreRadius, recipe).toBeCloseTo(conwayFanSupport(mesh) - 0.053, 10)
    }
  }, 30_000)
})

describe('verified mine layouts on synthesized topologies', () => {
  it.each([
    ['tccT', 'standard', 31, 0], ['tccT', 'hard', 43, 0],
    ['tccC', 'hard', 43, 0], ['tckC', 'hard', 43, 0], ['tctO', 'standard', 31, 1],
  ] as const)('solves a protected %s %s opening using seed %i after %i rotations', (recipe, level, seed, steps) => {
    const mesh = applyStoneWales(generateConway(recipe), steps, 27)
    const graph = mesh.faces.map(f => f.neighbors), { opening, mines } = conwayBoardParameters(mesh, recipe)
    const make = (limit: number) => generateMines(graph, mines[level], opening, seed, 'no-guess', limit, 'mixed')
    const generated = make(48)
    expect(generated.meta.verifiedNoGuess).toBe(true)
    expect(generated.mines.size).toBe(mines[level])
    for (const id of [opening, ...graph[opening]]) expect(generated.mines.has(id)).toBe(false)
    expect(solveBoard(graph, generated.mines, opening).solved).toBe(true)
    expect(make(generated.meta.attempts)).toEqual(generated)
    const game = new Minesweeper(graph, mines[level], seed, { strategy: 'mixed' })
    game.reveal(opening)
    expect(game.generationMeta).toEqual(generated.meta)
  })

  it('keeps a verified opening flood in reserve while seeking a layout with deductions', () => {
    const recipe = 'ctcT', mesh = generateConway(recipe), graph = mesh.faces.map(f => f.neighbors)
    const { opening, mines } = conwayBoardParameters(mesh, recipe)
    const limited = generateMines(graph, mines.hard, opening, 43, 'no-guess', 4, 'mixed')
    expect(limited.meta.verifiedNoGuess).toBe(true)
    expect(solveBoard(graph, limited.mines, opening).totalSteps).toBe(0)
    const game = new Minesweeper(graph, mines.hard, 43, { strategy: 'mixed' })
    game.reveal(opening)
    expect(game.status).toBe('playing')
    expect(game.generationMeta?.verifiedNoGuess).toBe(true)
  })

  it('preserves the classic draw and reports zero-budget and unprotectable layouts accurately', () => {
    const graph = [[1], [0, 2, 3], [1], [1]]
    const mixed = (limit: number) => generateMines(graph, 1, 0, 31, 'no-guess', limit, 'mixed')
    expect(mixed(0)).toEqual(generateMines(graph, 1, 0, 31, 'no-guess', 0))
    expect(mixed(12).meta).toMatchObject({ attempts: 12, verifiedNoGuess: false })
    const dense = generateMines([[1, 2], [0, 2], [0, 1]], 2, 0, 1, 'no-guess', 50, 'mixed')
    expect(dense.mines).toEqual(new Set([1, 2]))
    expect(dense.meta).toMatchObject({ attempts: 0, verifiedNoGuess: false })
    expect(generateMines(graph, 1, 0, 31, 'classic', 30, 'mixed')).toEqual(generateMines(graph, 1, 0, 31, 'classic'))
  })
})
