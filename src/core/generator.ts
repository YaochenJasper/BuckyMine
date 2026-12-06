import { validateMineCount, type Graph } from './board'
import { Mulberry32 } from './prng'
import { solveBoard, type Tier } from './solver'

export type GameMode = 'no-guess' | 'classic'
export type MineStrategy = 'dispersed' | 'mixed'
export interface GenerationMeta {
  readonly mode: GameMode
  readonly attempts: number
  readonly maxTierUsed: Tier
  readonly verifiedNoGuess: boolean
}

// Keep the Stage 1.5 partial Fisher–Yates draw, including its pool order and PRNG consumption.
function draw(far: readonly number[], near: readonly number[], count: number, seed: number) {
  const random = Mulberry32(seed)
  const mines = new Set<number>()
  for (const candidates of [far, near]) {
    if (mines.size === count) break
    const take = Math.min(candidates.length, count - mines.size)
    const pool = [...candidates]
    for (let i = 0; i < take; i++) {
      const j = i + Math.floor(random() * (pool.length - i))
      mines.add(pool[j])
      pool[j] = pool[i]
    }
  }
  return mines
}

// Build a connected region of zero clues starting at the click. Every
// discovered face lies in the closed neighborhood of that region, so the
// real opening flood will reveal it. Leave a few additional safe faces at
// its frontier for the public solver to deduce.
function drawFrontier(graph: Graph, count: number, first: number, seed: number, reserve: number) {
  const random = Mulberry32(seed), priority = graph.map(() => random())
  const safe = new Set([first]), queue = [first]
  const target = Math.max(1 + graph[first].length, graph.length - count - reserve)
  for (let head = 0; head < queue.length; head++) {
    const added = graph[queue[head]].filter(id => !safe.has(id))
    if (safe.size + added.length > target) continue
    added.sort((a, b) => priority[a] - priority[b])
    for (const id of added) { safe.add(id); queue.push(id) }
  }
  // Favor safe frontier cells with several visible witnesses. The rest
  // form the requested mine complement, including on disconnected graphs.
  const witnesses = graph.map(ns => ns.filter(id => safe.has(id)).length)
  const outside = graph.flatMap((_, id) => safe.has(id) ? [] : [id])
  outside.sort((a, b) => witnesses[a] - witnesses[b] || priority[a] - priority[b])
  return new Set(outside.slice(0, count))
}

export function generateMines(
  graph: Graph, mineCount: number, firstClick: number, seed: number,
  mode: GameMode = 'no-guess', maxAttempts = 720, strategy: MineStrategy = 'dispersed',
): { mines: ReadonlySet<number>; meta: GenerationMeta } {
  validateMineCount(graph, mineCount)
  if (!Number.isInteger(firstClick) || !graph[firstClick]) throw new RangeError('Invalid first cell')
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 0) throw new RangeError('Invalid attempt limit')

  const neighbors = new Set(graph[firstClick])
  neighbors.delete(firstClick)
  const near = [...neighbors]
  const far = graph.flatMap((_, id) => id !== firstClick && !neighbors.has(id) ? [id] : [])
  let mines = draw(far, near, mineCount, seed)
  let maxTierUsed: Tier = 1
  if (mode === 'classic') {
    return { mines, meta: { mode, attempts: 1, maxTierUsed, verifiedNoGuess: false } }
  }
  // When the halo cannot be protected, keep the first click safe and expose the fallback immediately.
  let limit = mineCount > far.length ? 0 : maxAttempts
  let openingVictory: ReadonlySet<number> | undefined
  for (let attempt = 0; attempt < limit; attempt++) {
    if (attempt > 0) {
      const attemptSeed = (seed + Math.imul(attempt, 0x9e3779b9)) >>> 0
      // Large synthetic rings can make uniformly scattered mines ambiguous
      // for hundreds of consecutive draws. A shorter frontier gives their
      // clues a different set of deductions, checked by the same solver.
      if (strategy === 'mixed' && attempt >= 3 && attempt % 4 !== 0) {
        const reserve = attempt >= 16 && attempt % 5 === 0 ? 0 : 2 + attempt % 7
        mines = drawFrontier(graph, mineCount, firstClick, attemptSeed, reserve)
      } else mines = draw(far, near, mineCount, attemptSeed)
    }
    const result = solveBoard(graph, mines, firstClick, { maxTier: 4 })
    maxTierUsed = result.maxTierUsed
    if (result.solved) {
      if (strategy !== 'mixed' || result.totalSteps > 0 || !mineCount || mineCount === far.length) {
        return { mines, meta: { mode, attempts: attempt + 1, maxTierUsed, verifiedNoGuess: true } }
      }
      // Some small cages win on the opening flood. Keep that proof while
      // trying up to twelve more draws for a board with player deductions.
      if (!openingVictory) {
        openingVictory = mines
        limit = Math.min(limit, attempt + 13)
      }
    }
  }
  if (openingVictory) return { mines: openingVictory, meta: { mode, attempts: limit, maxTierUsed: 1, verifiedNoGuess: true } }
  return { mines, meta: { mode, attempts: limit, maxTierUsed, verifiedNoGuess: false } }
}
