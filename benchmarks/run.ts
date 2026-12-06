import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { cpus } from 'node:os'
import { join } from 'node:path'
import type { Graph } from '../src/core/board'
import { generateMines } from '../src/core/generator'
import { createNanotube, nanotubeMines, nanotubeOpening } from '../src/core/nanotube'
import { ringCensus } from '../src/core/ringMesh'
import { solveBoard, type Tier } from '../src/core/solver'
import { applyStoneWales } from '../src/core/stoneWales'
import { topologyPresets, type TopologyMesh } from '../src/core/topologies'
import { drawAblation, drawPhaseTransition, drawTopologies } from './charts'

const tiers = [1, 2, 3, 4] as const
const mutationSeed = 27
const maxAttempts = 200
const warmupSeed = 0xffffff00
const densities = [14, 18, 22, 26, 30, 34, 38]

interface Specimen {
  id: string
  label: string
  mesh: TopologyMesh
  opening: number
  mines: number
}

export interface TierSummary {
  tier: Tier
  solved: number
  winPct: number
  newlySolved: number | null
  meanMs: number
  p95Ms: number
}

export interface TopologySummary {
  id: string
  label: string
  faces: number
  eulerChi: number
  opening: number
  openingNeighbors: number[]
  mines: number
  densityPct: number
  boards: number
  graphSha256: string
  layoutsSha256: string
  ringCensus: Record<number, number>
  tiers: TierSummary[]
  highestTierAmongWins: { tier: Tier; count: number; pct: number | null }[]
  openingOnlyWins: number
}

export interface PhaseSummary {
  mines: number
  densityPct: number
  boards: number
  verified: number
  verifiedPct: number
  meanAttempts: number
  meanMs: number
  p95Ms: number
}

// Raw measurements keep time in integer nanoseconds. The matching column names are saved in JSON.
type ClassicSample = [seed: number, minimumWinningTier: number, maxTierUsedAtL4: Tier,
  stepsAtL4: number, l1Ns: number, l2Ns: number, l3Ns: number, l4Ns: number]
type PhaseSample = [seed: number, verified: number, attempts: number, generationNs: number]

function makeSpecimens() {
  const definitions = [
    ['graphene', '石墨烯'], ['biphenylene', '联苯烯 4–6–8'], ['saddle', '双曲七元马鞍'],
    ['c60', 'C60'], ['c240', 'C240'], ['nanotube', 'CNT(9,4)'], ['mobius', '莫比乌斯带'], ['torus', '碳纳米甜甜圈'],
  ] as const
  const main = definitions.map(([id, label]): Specimen => {
    if (id === 'nanotube') {
      const mesh = createNanotube(9, 4)
      return { id: 'cnt-9-4', label, mesh, opening: nanotubeOpening(mesh), mines: nanotubeMines(mesh.faces.length).standard }
    }
    const preset = topologyPresets[id]
    return { id, label, mesh: preset.create(), opening: preset.opening, mines: preset.mines.standard }
  })
  const graphene = main[0]
  const control = { ...graphene, id: 'graphene-sw3', label: '石墨烯 SW ×3', mesh: applyStoneWales(graphene.mesh, 3, mutationSeed) }
  assert.equal(control.mesh.meta.stoneWalesSteps, 3)
  return { main, control }
}

const round = (value: number) => Number(value.toFixed(6))
const pct = (count: number, total: number) => round(100 * count / total)
const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

function elapsedSummary(ns: number[]) {
  const sorted = [...ns].sort((a, b) => a - b)
  const rank = Math.ceil(0.95 * sorted.length)
  return { meanMs: round(mean(ns) / 1e6), p95Ms: sorted[rank - 1] / 1e6 }
}

function checkOpening(graph: Graph, mines: ReadonlySet<number>, opening: number, requested: number) {
  assert.equal(mines.size, requested)
  assert.ok(!mines.has(opening) && graph[opening].every(id => !mines.has(id)), 'First-click halo must be safe')
}

function measureClassic(specimen: Specimen, boards: number) {
  const { id, label, mesh, opening, mines } = specimen
  const graph = mesh.faces.map(face => face.neighbors)
  const layouts = createHash('sha256')
  const samples: ClassicSample[] = []
  const warmup = generateMines(graph, mines, opening, warmupSeed, 'classic').mines
  for (const maxTier of tiers) solveBoard(graph, warmup, opening, { maxTier })

  for (let seed = 1; seed <= boards; seed++) {
    const layout = generateMines(graph, mines, opening, seed, 'classic').mines
    checkOpening(graph, layout, opening, mines)
    layouts.update(JSON.stringify([...layout].sort((a, b) => a - b)) + '\n')
    const elapsed = [0, 0, 0, 0], solved = [false, false, false, false]
    let maxTierUsedAtL4: Tier = 1, stepsAtL4 = 0
    // Each cap runs first equally often across the 500 paired seeds.
    for (let offset = 0; offset < tiers.length; offset++) {
      const tier = tiers[(seed - 1 + offset) % tiers.length]
      const start = process.hrtime.bigint()
      const result = solveBoard(graph, layout, opening, { maxTier: tier })
      elapsed[tier - 1] = Number(process.hrtime.bigint() - start)
      solved[tier - 1] = result.solved
      if (tier === 4) {
        maxTierUsedAtL4 = result.maxTierUsed
        stepsAtL4 = result.totalSteps
      }
    }
    const minimumWinningTier = solved.indexOf(true) + 1  // zero if no cap solves this layout
    assert.ok(tiers.every(tier => solved[tier - 1] === (minimumWinningTier > 0 && tier >= minimumWinningTier)),
      'Increasing the cap must preserve every lower-tier win')
    if (solved[3]) assert.equal(maxTierUsedAtL4, minimumWinningTier)
    samples.push([seed, minimumWinningTier, maxTierUsedAtL4, stepsAtL4, elapsed[0], elapsed[1], elapsed[2], elapsed[3]])
  }

  const wins = samples.filter(row => row[1] !== 0)
  const highestTierAmongWins = tiers.map(tier => {
    const count = wins.filter(row => row[2] === tier).length
    return { tier, count, pct: wins.length ? pct(count, wins.length) : null }
  })
  const tierResults = tiers.map(tier => {
    const solved = wins.filter(row => row[1] <= tier).length
    const newlySolved = tier === 1 ? null : wins.filter(row => row[1] === tier).length
    return { tier, solved, winPct: pct(solved, boards), newlySolved, ...elapsedSummary(samples.map(row => row[3 + tier])) }
  })
  const summary: TopologySummary = {
    id, label, faces: graph.length, eulerChi: mesh.meta.eulerChi, opening,
    openingNeighbors: [...graph[opening]], mines, densityPct: pct(mines, graph.length), boards,
    graphSha256: createHash('sha256').update(JSON.stringify(graph)).digest('hex'),
    layoutsSha256: layouts.digest('hex'), ringCensus: Object.fromEntries(ringCensus(mesh)),
    tiers: tierResults, highestTierAmongWins, openingOnlyWins: wins.filter(row => row[3] === 0).length,
  }
  return { summary, samples }
}

function measureDensity(graph: Graph, opening: number, mines: number, boards: number) {
  const samples: PhaseSample[] = []
  generateMines(graph, mines, opening, warmupSeed, 'no-guess', maxAttempts, 'dispersed')
  for (let seed = 1; seed <= boards; seed++) {
    const start = process.hrtime.bigint()
    const { mines: layout, meta } = generateMines(graph, mines, opening, seed, 'no-guess', maxAttempts, 'dispersed')
    const elapsedNs = Number(process.hrtime.bigint() - start)
    checkOpening(graph, layout, opening, mines)
    assert.equal(solveBoard(graph, layout, opening, { maxTier: 4 }).solved, meta.verifiedNoGuess)
    assert.ok(meta.attempts >= 1 && meta.attempts <= maxAttempts)
    if (!meta.verifiedNoGuess) assert.equal(meta.attempts, maxAttempts)
    samples.push([seed, Number(meta.verifiedNoGuess), meta.attempts, elapsedNs])
  }
  const verified = samples.filter(row => row[1]).length
  const summary: PhaseSummary = {
    mines, densityPct: pct(mines, graph.length), boards, verified, verifiedPct: pct(verified, boards),
    meanAttempts: mean(samples.map(row => row[2])), ...elapsedSummary(samples.map(row => row[3])),
  }
  return { summary, samples }
}

// The public command fixes the published sample sizes. Small runs use another directory for development checks.
export function run(classicBoards = 500, phaseBoards = 200, root = process.cwd()) {
  const started = process.hrtime.bigint()
  const specimens = makeSpecimens()
  const topologies: TopologySummary[] = []
  const classicSamples: Record<string, ClassicSample[]> = {}
  const phaseSamples: Record<number, PhaseSample[]> = {}
  for (const specimen of [...specimens.main, specimens.control]) {
    const { summary, samples } = measureClassic(specimen, classicBoards)
    topologies.push(summary)
    classicSamples[specimen.id] = samples
    console.log(`${specimen.label}   L4 ${summary.tiers[3].solved}/${classicBoards}`)
  }
  const control = topologies.pop()!
  const ablation = topologies.filter(row => row.id === 'c240' || row.id === 'cnt-9-4')
  const c240 = specimens.main.find(specimen => specimen.id === 'c240')!
  const graph = c240.mesh.faces.map(face => face.neighbors)
  const phaseTransition = densities.map(mines => {
    const { summary, samples } = measureDensity(graph, c240.opening, mines, phaseBoards)
    phaseSamples[mines] = samples
    console.log(`C240 / ${mines} mines   verified ${summary.verified}/${phaseBoards}   mean attempts ${summary.meanAttempts}`)
    return summary
  })
  const report = {
    schemaVersion: 1,
    environment: { node: process.version, platform: process.platform, arch: process.arch, cpu: cpus()[0]?.model },
    protocol: {
      classic: { mode: 'classic', seedFirst: 1, seedLast: classicBoards, mainBoards: topologies.length * classicBoards,
        supplementalBoards: classicBoards, maxTiers: tiers, opening: 'Game recommended face, zero-based IDs.',
        layout: 'One generateMines draw per seed and specimen, reused for all four independent solveBoard calls.',
        ablation: 'C240 and CNT(9,4) repeat the same two rows of the main topology experiment.' },
      topologyControl: { base: 'graphene', bondRotations: 3, mutationSeed,
        comparison: 'Fixed mutant; paired mine seeds, each drawn outside its own first-click halo.' },
      phase: { id: c240.id, faces: graph.length, opening: c240.opening, mode: 'no-guess', strategy: 'dispersed',
        seedFirst: 1, seedLast: phaseBoards, maxAttempts, requestedMineCounts: densities,
        audit: 'Every returned layout is solved again at L4 after stopping its generation timer.' },
      denominators: { winPct: 'All classic boards at this cap.', highestTierAmongWins: 'L4 wins only; L1 includes opening-only wins.',
        verifiedPct: 'All generator calls, including attempts-cap fallbacks.', meanAttempts: 'All generator calls, including failures.' },
      timing: { clock: 'process.hrtime.bigint()', rawUnit: 'ns', summaries: 'ms',
        classic: 'Entire solveBoard call including opening/flood, all boards, excludes mine placement. Cap order rotates by seed.',
        generation: 'Entire generateMines call including its validation attempts, all boards; excludes post-call audits.',
        warmup: 'One unmeasured opening per specimen (all four caps) and per density, seed ' + warmupSeed,
        percentile: 'Nearest rank: sorted[ceil(0.95 * n) - 1]. Timing varies with CPU and load.' },
      checksums: { graphSha256: 'UTF-8 JSON.stringify(adjacency list in game order).',
        layoutsSha256: 'In seed order, UTF-8 JSON.stringify(sorted numeric mine IDs) and a newline per layout.' },
    },
    ablation, topologies, stoneWalesControl: { ...control, mutationSeed, swSteps: 3 }, phaseTransition,
    observations: {
      classicColumns: ['seed', 'minimumWinningTierOr0', 'maxTierUsedAtL4', 'stepsAtL4', 'L1ns', 'L2ns', 'L3ns', 'L4ns'],
      phaseColumns: ['seed', 'verified0or1', 'attempts', 'generationNs'],
      classic: classicSamples, phaseByMineCount: phaseSamples,
    },
  }
  const images = join(root, 'docs', 'images'), benchmarkDir = join(root, 'benchmarks')
  mkdirSync(images, { recursive: true })
  mkdirSync(benchmarkDir, { recursive: true })
  writeFileSync(join(benchmarkDir, 'results.json'), JSON.stringify(report, null, 2) + '\n')
  writeFileSync(join(images, 'chart-ablation.svg'), drawAblation(ablation))
  writeFileSync(join(images, 'chart-topologies.svg'), drawTopologies(topologies, control))
  writeFileSync(join(images, 'chart-phase-transition.svg'), drawPhaseTransition(phaseTransition))
  console.log(`Wrote results.json and three SVG figures in ${(Number(process.hrtime.bigint() - started) / 1e9).toFixed(2)} s.`)
}
