import { Board, type CellView, type Graph } from './board'
import { conflictedRisks, enumerationHint, enumerationRiskMap, splitFrontier, type Component, type Constraint } from './enumeration'

export { formatGuessRisk } from './enumeration'
export type Tier = 1 | 2 | 3 | 4
export interface SolverOptions { maxTier?: Tier }

interface HintDetails {
  targets: number[]
  sourceCells: number[]
  reason: string
  equation?: string
  /** Add entries with the same cellId in integer arithmetic to recover a large source weight. */
  equationTerms?: { cellId: number; weight: number }[]
}
export interface DeterministicHint extends HintDetails { tier: Tier; action: 'reveal' | 'flag' }
export interface ProbabilityHint extends HintDetails { tier: 'prob'; action: 'guess'; probability: number }
export type Hint = DeterministicHint | ProbabilityHint

export interface CellEvidence {
  /** Hidden variables in the component at this step. The unconstrained sea has no component. */
  readonly componentSize: number
  /**
   * Counts in the stated ensemble. A deterministic proof admits just one binary value.
   * Without a mine total, a 'component' risk given priors weights these solutions by them.
   */
  readonly totalSolutions: bigint
  readonly mineSolutions: bigint
  readonly source: 'deterministic' | 'component' | 'coupled' | 'sea'
}

export interface RiskMapResult {
  /** Exact marginals for hidden frontier cells and cells proved safe or mined. */
  cellRisks: Map<number, number>
  /** Counted evidence for each exact marginal, including free cells with a known seaRisk. */
  cellEvidence: Map<number, CellEvidence>
  /** The common marginal for hidden cells outside every clue, when it is determined. */
  seaRisk: number | null
  truncatedComponents: number
  hasConflict: boolean
}

function fitsTotal(constraints: Constraint[], hiddenCount: number, remaining: number | undefined) {
  return remaining === undefined || (Number.isInteger(remaining) && remaining >= 0 && remaining <= hiddenCount &&
    constraints.every(clue => clue.remaining <= remaining && remaining - clue.remaining <= hiddenCount - clue.unknown.length))
}

function readConstraints(graph: Graph, cells: readonly CellView[], totalMines?: number) {
  if (graph.length !== cells.length) return null
  const constraints: Constraint[] = [], hidden: number[] = []
  const sums = new Map<string, number>()
  let flags = 0
  for (const [id, cell] of cells.entries()) {
    if (cell.state === 'hidden') { hidden.push(id); continue }
    if (cell.state === 'flagged') { flags++; continue }
    if (cell.state !== 'revealed') return null
    let remaining = cell.clue
    const unknown: number[] = []
    for (const n of graph[id]) {
      const neighbor = cells[n]
      if (!neighbor) return null
      if (neighbor.state === 'hidden') unknown.push(n)
      if (neighbor.state === 'flagged') remaining--
    }
    if (!Number.isInteger(remaining) || remaining < 0 || remaining > unknown.length) return null
    if (unknown.length) {
      unknown.sort((a, b) => a - b)
      const key = unknown.join(',')
      const previous = sums.get(key)
      if (previous !== undefined && previous !== remaining) return null
      sums.set(key, remaining)
      constraints.push({ id, unknown, remaining })
    }
  }
  const remaining = totalMines === undefined ? undefined : totalMines - flags
  if (!fitsTotal(constraints, hidden.length, remaining)) return null
  return { constraints, hidden, remaining }
}

function directHint(constraints: Constraint[]): DeterministicHint | null {
  for (const { id, unknown, remaining } of constraints) {
    if (remaining === 0 || remaining === unknown.length) {
      const safe = remaining === 0
      return {
        tier: 1, action: safe ? 'reveal' : 'flag', targets: unknown, sourceCells: [id],
        reason: safe
          ? `第 ${id + 1} 环的邻雷已标齐，其余 ${unknown.length} 个未标邻环可揭开。`
          : `第 ${id + 1} 环还缺 ${remaining} 枚邻雷，正好等于未标邻环数，这些环都应插旗。`,
      }
    }
  }
  return null
}

function* subsetBounds(constraints: Constraint[]) {
  for (const a of constraints) {
    for (const b of constraints) {
      const size = b.unknown.length - a.unknown.length
      const difference = b.remaining - a.remaining
      if (size <= 0 || (difference > 0 && difference < size)) continue
      if (a.unknown.every(n => b.unknown.includes(n))) {
        yield { a, b, difference, targets: b.unknown.filter(n => !a.unknown.includes(n)) }
      }
    }
  }
}

function subsetHint(constraints: Constraint[]): DeterministicHint | null {
  for (const { a, b, difference, targets } of subsetBounds(constraints)) {
    if (difference < 0 || difference > targets.length) continue
    const safe = difference === 0
    return {
      tier: 2, action: safe ? 'reveal' : 'flag', targets, sourceCells: [a.id, b.id],
      reason: `第 ${b.id + 1} 环包含第 ${a.id + 1} 环的所有未标邻环，多出的 ${targets.length} 环分得 ${difference} 枚雷，均可${safe ? '揭开' : '插旗'}。`,
    }
  }
  return null
}

const abs = (n: bigint) => n < 0n ? -n : n
function gcd(a: bigint, b: bigint) {
  a = abs(a)
  b = abs(b)
  while (b) [a, b] = [b, a % b]
  return a
}

// The sparse combination of original clues always reproduces the whole augmented row.
// Its coefficient gcd therefore also divides every entry of that row, including the RHS.
function reducedRows({ clues, variables }: Component) {
  const index = new Map(variables.map((id, i) => [id, i]))
  const n = variables.length
  const rows = clues.map(clue => {
    const values = Array<bigint>(n + 1).fill(0n)
    clue.unknown.forEach(id => { values[index.get(id)!] = 1n })
    values[n] = BigInt(clue.remaining)
    return { values, combo: new Map([[clue.id, 1n]]) }
  })

  let rank = 0
  for (let col = 0; col < n && rank < rows.length; col++) {
    let best = rank
    for (let i = rank + 1; i < rows.length; i++) {
      if (abs(rows[i].values[col]) > abs(rows[best].values[col])) best = i
    }
    if (rows[best].values[col] === 0n) continue
    const pivot = rows[best]
    rows[best] = rows[rank]
    rows[rank] = pivot
    if (pivot.values[col] < 0n) {
      for (let k = 0; k <= n; k++) pivot.values[k] = -pivot.values[k]
      for (const [id, weight] of pivot.combo) pivot.combo.set(id, -weight)
    }
    for (const row of rows) {
      if (row === pivot || row.values[col] === 0n) continue
      const common = gcd(pivot.values[col], row.values[col])
      const scale = pivot.values[col] / common, subtract = row.values[col] / common
      for (let k = 0; k <= n; k++) row.values[k] = scale * row.values[k] - subtract * pivot.values[k]
      if (scale !== 1n) {
        for (const [id, weight] of row.combo) row.combo.set(id, scale * weight)
      }
      for (const [id, weight] of pivot.combo) {
        const next = (row.combo.get(id) ?? 0n) - subtract * weight
        if (next === 0n) row.combo.delete(id)
        else row.combo.set(id, next)
      }
      let divisor = 0n
      for (const weight of row.combo.values()) {
        divisor = gcd(divisor, weight)
        if (divisor === 1n) break
      }
      if (divisor > 1n) {
        for (let k = 0; k <= n; k++) row.values[k] /= divisor
        for (const [id, weight] of row.combo) row.combo.set(id, weight / divisor)
      }
    }
    rank++
  }
  return rows
}

interface LinearDeduction {
  safe: number[]
  mines: number[]
  combo: Map<number, bigint>
}

function* linearBounds(components: Component[]): Generator<LinearDeduction | false> {
  for (const part of components) {
    const n = part.variables.length
    for (const { values, combo } of reducedRows(part)) {
      let minSum = 0n, maxSum = 0n, divisor = 0n
      const negative: number[] = [], positive: number[] = []
      for (let i = 0; i < n; i++) {
        if (values[i] < 0n) { minSum += values[i]; negative.push(part.variables[i]) }
        if (values[i] > 0n) { maxSum += values[i]; positive.push(part.variables[i]) }
        if (divisor !== 1n) divisor = gcd(divisor, values[i])
      }
      const rhs = values[n]
      if (rhs < minSum || rhs > maxSum || (divisor > 1n && rhs % divisor !== 0n)) {
        yield false
        return
      }
      if (minSum === maxSum || (rhs !== minSum && rhs !== maxSum)) continue
      const safe = rhs === maxSum ? negative : positive, mines = rhs === maxSum ? positive : negative
      yield { safe, mines, combo }
    }
  }
}

function exactEquationTerms(sources: [number, bigint][]) {
  const terms: NonNullable<HintDetails['equationTerms']> = []
  for (const [cellId, weight] of sources) {
    let left = abs(weight)
    while (left > 0n) {
      // Keep at most 53 significant bits per Number. The remaining low bits are
      // separate terms of the same source, so the public certificate stays exact.
      const shift = BigInt(Math.max(0, left.toString(2).length - 53))
      const chunk = (left >> shift) << shift
      const value = Number(weight < 0n ? -chunk : chunk)
      terms.push({ cellId, weight: value })
      left -= chunk
    }
  }
  return terms
}

function linearHint(components: Component[]): DeterministicHint | null | false {
  let chosen: LinearDeduction | undefined
  let priority = -1
  for (const deduction of linearBounds(components)) {
    if (!deduction) return false
    if (priority === 3) continue
    const weights = [...deduction.combo.values()]
    // Every published L3 deduction needs a complete certificate in the public number format.
    // On synthetic systems beyond its exponent range, consider the other exact rows.
    if (weights.some(weight => !Number.isFinite(Number(weight)))) continue
    const singleTerms = weights.every(weight => BigInt(Number(weight)) === weight)
    const rank = (deduction.safe.length ? 2 : 0) + (singleTerms ? 1 : 0)
    if (rank > priority) {
      chosen = deduction
      priority = rank
    }
  }
  if (!chosen) return null
  const { safe, mines, combo } = chosen
  const sources = [...combo].sort(([a], [b]) => a - b)
  const sourceCells = sources.map(([id]) => id)
  const rings = sourceCells.slice(0, 5).map(id => id + 1).join('、')
  const clues = sourceCells.length > 5 ? `第 ${rings} 等 ${sourceCells.length} 环` : `第 ${rings} 环`
  const left = sources.slice(0, 5).map(([id, weight], i) => {
    const sign = i === 0 ? (weight < 0n ? '−' : '') : (weight < 0n ? ' − ' : ' + ')
    const magnitude = abs(weight)
    return `${sign}${magnitude === 1n ? '' : magnitude}R${id + 1}`
  }).join('') + (sources.length > 5 ? ' …' : '')
  const conclusions = [...safe.map(id => `R${id + 1} 安全`), ...mines.map(id => `R${id + 1} 必雷`)]
  const reveal = safe.length > 0
  return {
    tier: 3, action: reveal ? 'reveal' : 'flag', targets: reveal ? safe : mines, sourceCells,
    reason: `将${clues}的线索联立消元，等式取到极值，目标环均${reveal ? '安全' : '有雷'}。`,
    equation: left + ' ⇒ ' + conclusions.join('，'),
    equationTerms: exactEquationTerms(sources),
  }
}

function nextHint(
  graph: Graph, cells: readonly CellView[], totalMines: number | undefined, maxTier: Tier, allowGuess: boolean,
): Hint | null {
  const board = readConstraints(graph, cells, totalMines)
  if (!board || !board.hidden.length) return null
  const direct = directHint(board.constraints)
  if (direct || maxTier === 1) return direct
  const subset = subsetHint(board.constraints)
  if (subset || maxTier === 2) return subset
  // Disjoint frontiers form independent diagonal blocks of the same linear system.
  const components = splitFrontier(board.constraints)
  const linear = linearHint(components)
  if (linear === false) return null
  if (linear || maxTier === 3) return linear
  return enumerationHint(components, board.hidden, board.remaining, allowGuess)
}

export function solveGame(
  graph: Graph, cells: readonly CellView[], totalMines?: number, options: SolverOptions = {},
): DeterministicHint | null {
  const hint = nextHint(graph, cells, totalMines, options.maxTier ?? 4, false)
  return hint?.tier === 'prob' ? null : hint
}

export function findHint(
  graph: Graph, cells: readonly CellView[], totalMines?: number, options: SolverOptions = {},
): Hint | null {
  return nextHint(graph, cells, totalMines, options.maxTier ?? 4, totalMines !== undefined)
}

function fixCells(batch: Map<number, number>, targets: number[], value: number) {
  for (const id of targets) {
    const previous = batch.get(id)
    if (previous !== undefined && previous !== value) return false
    batch.set(id, value)
  }
  return true
}

/**
 * `priors[id]` is the public mine probability of each cell, independent across cells.
 * It applies only without `totalMines`, as on endless boards whose density is known.
 */
export function computeRiskMap(
  graph: Graph, cells: readonly CellView[], totalMines?: number, priors?: readonly number[],
): RiskMapResult {
  const board = readConstraints(graph, cells, totalMines)
  if (!board) return conflictedRisks()
  let { constraints, hidden, remaining } = board
  const fixed = new Map<number, number>()
  const evidence = new Map<number, CellEvidence>()

  // Substitute deductions into a private copy of the public equations. A proven safe cell
  // contributes zero to those equations, but supplies no new clue of its own.
  for (;;) {
    const batch = new Map<number, number>()
    let components: Component[] | undefined
    for (const clue of constraints) {
      if (clue.remaining !== 0 && clue.remaining !== clue.unknown.length) continue
      if (!fixCells(batch, clue.unknown, clue.remaining === 0 ? 0 : 1)) return conflictedRisks()
    }
    if (!batch.size) {
      for (const { difference, targets } of subsetBounds(constraints)) {
        if (difference < 0 || difference > targets.length) return conflictedRisks()
        if (!fixCells(batch, targets, difference === 0 ? 0 : 1)) return conflictedRisks()
      }
    }
    if (!batch.size) {
      components = splitFrontier(constraints)
      for (const deduction of linearBounds(components)) {
        if (!deduction || !fixCells(batch, deduction.safe, 0) || !fixCells(batch, deduction.mines, 1)) {
          return conflictedRisks()
        }
      }
      if (!batch.size) return enumerationRiskMap(components, hidden, remaining, fixed, evidence, priors)
    }

    for (const part of components ?? splitFrontier(constraints)) {
      for (const id of part.variables) {
        const value = batch.get(id)
        if (value === undefined) continue
        fixed.set(id, value)
        evidence.set(id, { componentSize: part.variables.length, totalSolutions: 1n,
          mineSolutions: BigInt(value), source: 'deterministic' })
        if (remaining !== undefined) remaining -= value
      }
    }
    hidden = hidden.filter(id => !batch.has(id))
    const residual: Constraint[] = []
    for (const clue of constraints) {
      let needed = clue.remaining
      const unknown: number[] = []
      for (const id of clue.unknown) {
        const value = batch.get(id)
        if (value === undefined) unknown.push(id)
        else needed -= value
      }
      if (needed < 0 || needed > unknown.length) return conflictedRisks()
      if (unknown.length) residual.push({ id: clue.id, unknown, remaining: needed })
    }
    constraints = residual
    if (!fitsTotal(constraints, hidden.length, remaining)) return conflictedRisks()
  }
}

export interface SolveBoardResult {
  solved: boolean
  maxTierUsed: Tier
  stepsByTier: Record<Tier, number>
  totalSteps: number
}

export function solveBoard(
  graph: Graph, mines: ReadonlySet<number> | readonly number[], firstClick: number, options: SolverOptions = {},
): SolveBoardResult {
  const layout = new Set(mines)
  const board = new Board(graph, layout.size, () => layout)
  const stepsByTier: Record<Tier, number> = { 1: 0, 2: 0, 3: 0, 4: 0 }
  let maxTierUsed: Tier = 1, totalSteps = 0
  board.reveal(firstClick)
  while (board.status === 'playing') {
    const hint = solveGame(graph, board.cells, board.mineCount, options)
    if (!hint || !board.applyDeduction(hint.action, hint.targets)) break
    stepsByTier[hint.tier]++
    totalSteps++
    if (hint.tier > maxTierUsed) maxTierUsed = hint.tier
  }
  return { solved: board.status === 'won', maxTierUsed, stepsByTier, totalSteps }
}
