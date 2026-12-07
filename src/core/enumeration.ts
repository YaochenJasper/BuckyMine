import type { CellEvidence, DeterministicHint, Hint, RiskMapResult } from './solver'

export interface Constraint {
  id: number
  unknown: number[]
  remaining: number
}

export interface Component {
  clues: Constraint[]
  variables: number[]
}

export function splitFrontier(constraints: Constraint[]): Component[] {
  const owners = new Map<number, Constraint[]>()
  for (const clue of constraints) {
    for (const id of clue.unknown) {
      const list = owners.get(id)
      if (list) list.push(clue)
      else owners.set(id, [clue])
    }
  }

  const components: Component[] = []
  const visited = new Set<Constraint>()
  for (const start of constraints) {
    if (visited.has(start)) continue
    const clues = [start], variables = new Set<number>()
    visited.add(start)
    for (let head = 0; head < clues.length; head++) {
      for (const id of clues[head].unknown) {
        if (variables.has(id)) continue
        variables.add(id)
        for (const neighbor of owners.get(id)!) {
          if (visited.has(neighbor)) continue
          visited.add(neighbor)
          clues.push(neighbor)
        }
      }
    }
    components.push({
      clues: clues.sort((a, b) => a.id - b.id),
      variables: [...variables].sort((a, b) => a - b),
    })
  }
  return components
}

const VARIABLE_LIMIT = 28
const SOLUTION_LIMIT = 20_000

interface Models {
  truncated: false
  variables: number[]
  solutions: number
  ways: number[]         // ways[k] counts assignments containing k mines.
  mined: number[][]      // mined[v][k] counts those also containing mine v.
  /** With per-cell priors: sum of Π p or (1 − p) over solutions, and the part where v is a mine. */
  weight?: number
  minedWeight?: number[]
}

function enumerate({ clues, variables }: Component, priors?: readonly number[]): Models | { truncated: true } {
  if (variables.length > VARIABLE_LIMIT) return { truncated: true }
  const incidence = new Map(variables.map(id => [id, [] as number[]]))
  clues.forEach((c, i) => c.unknown.forEach(id => incidence.get(id)!.push(i)))
  const order = [...variables].sort((a, b) => incidence.get(b)!.length - incidence.get(a)!.length || a - b)
  const touched = order.map(id => incidence.get(id)!)
  const slots = clues.map(c => c.unknown.length), needed = clues.map(c => c.remaining)
  const ways = Array<number>(order.length + 1).fill(0)
  const mined = order.map(() => Array<number>(ways.length).fill(0))
  const assignment = new Uint8Array(order.length)
  const prior = priors && order.map(id => priors[id])
  const minedWeight = prior && order.map(() => 0)
  let solutions = 0, weight = 0

  // A false return unwinds the entire component on the first solution over the limit.
  function search(depth: number, count: number, w: number): boolean {
    if (depth === order.length) {
      if (solutions === SOLUTION_LIMIT) return false
      solutions++
      ways[count]++
      weight += w
      for (let v = 0; v < order.length; v++) {
        if (assignment[v]) {
          mined[v][count]++
          if (minedWeight) minedWeight[v] += w
        }
      }
      return true
    }
    for (const i of touched[depth]) slots[i]--
    for (let value = 0; value <= 1; value++) {
      assignment[depth] = value
      let possible = true
      for (const i of touched[depth]) {
        needed[i] -= value
        if (needed[i] < 0 || needed[i] > slots[i]) possible = false
      }
      const factor = prior ? (value ? prior[depth] : 1 - prior[depth]) : 1
      if (possible && !search(depth + 1, count + value, w * factor)) return false
      for (const i of touched[depth]) needed[i] += value
    }
    for (const i of touched[depth]) slots[i]++
    return true
  }

  return search(0, 0, 1)
    ? { truncated: false, variables: order, solutions, ways, mined, ...(minedWeight && { weight, minedWeight }) }
    : { truncated: true }
}

// Each coefficient counts complete assignments with that mine count.
function convolve(a: bigint[], b: bigint[], limit: number): bigint[] {
  const result = Array<bigint>(Math.min(limit + 1, a.length + b.length - 1)).fill(0n)
  for (let i = 0; i < a.length && i < result.length; i++) {
    if (a[i] === 0n) continue
    for (let j = 0; j < b.length && i + j < result.length; j++) {
      if (b[j] !== 0n) result[i + j] += a[i] * b[j]
    }
  }
  return result
}

function* binomialRow(n: number, limit: number) {
  let count = 1n
  yield count
  for (let k = 1; k <= Math.min(n, limit); k++) {
    count = count * BigInt(n - k + 1) / BigInt(k)
    yield count
  }
}

function probability(numerator: bigint, denominator: bigint) {
  if (numerator === 0n) return 0
  if (numerator === denominator) return 1
  if (denominator <= BigInt(Number.MAX_SAFE_INTEGER)) return Number(numerator) / Number(denominator)
  // Round the exact ratio once, retaining the distinction between a possible outcome and a certainty.
  let exponent = numerator.toString(2).length - denominator.toString(2).length
  if ((numerator << BigInt(-exponent)) < denominator) exponent--
  const shift = Math.min(1074, 52 - exponent)
  const scaled = numerator << BigInt(shift)
  let mantissa = scaled / denominator
  const twiceRemainder = 2n * (scaled % denominator)
  if (twiceRemainder > denominator || (twiceRemainder === denominator && mantissa % 2n === 1n)) mantissa++
  const rounded = Number(mantissa) * 2 ** -shift
  if (rounded === 1) return 1 - Number.EPSILON / 2
  return rounded === 0 ? Number.MIN_VALUE : rounded
}

// A guess always has nonzero risk, even when the displayed percentage rounds to an endpoint.
export function formatGuessRisk(risk: number) {
  const percent = risk * 100
  if (percent < 0.1) return '<0.1%'
  if (percent > 99.9) return '>99.9%'
  return Number(percent.toFixed(1)) + '%'
}

function coupledCounts(models: Models[], seaCount: number, remaining: number) {
  const seaWays = [...binomialRow(seaCount, remaining)]
  const ways = models.map(model => model.ways.map(BigInt))
  const prefix: bigint[][] = [[1n]], suffix: bigint[][] = []
  ways.forEach(counts => prefix.push(convolve(prefix[prefix.length - 1], counts, remaining)))
  suffix[models.length] = seaWays
  for (let i = models.length - 1; i >= 0; i--) suffix[i] = convolve(ways[i], suffix[i + 1], remaining)
  const allBoards = suffix[0][remaining] ?? 0n
  if (allBoards === 0n) return null

  const minedBoards = new Map<number, bigint>()
  models.forEach((model, i) => {
    const outside = convolve(prefix[i], suffix[i + 1], remaining)
    model.variables.forEach((id, v) => {
      let count = 0n
      model.mined[v].forEach((local, k) => {
        if (local && k <= remaining) count += BigInt(local) * (outside[remaining - k] ?? 0n)
      })
      minedBoards.set(id, count)
    })
  })
  // All sea cells are exchangeable. Sum their mine occurrences over full boards and divide equally.
  let seaMined = 0n
  if (seaCount) {
    for (let k = 1; k < seaWays.length; k++) {
      seaMined += BigInt(k) * seaWays[k] * (prefix[models.length][remaining - k] ?? 0n)
    }
    seaMined /= BigInt(seaCount)
  }
  return { allBoards, minedBoards, seaMined }
}

function coupledHint(
  models: Models[], hidden: number[], remaining: number, sourceCells: number[], allowGuess: boolean,
): Hint | null {
  const seaCount = hidden.length - models.reduce((sum, model) => sum + model.variables.length, 0)
  const counts = coupledCounts(models, seaCount, remaining)
  if (!counts) return null
  const { allBoards, minedBoards, seaMined } = counts

  const safe: number[] = [], mines: number[] = []
  let best = hidden[0], lowest = allBoards
  for (const id of hidden) {
    const count = minedBoards.get(id) ?? seaMined
    if (count === 0n) safe.push(id)
    if (count === allBoards) mines.push(id)
    if (count < lowest) { best = id; lowest = count }
  }
  if (safe.length || mines.length) {
    const reveal = safe.length > 0
    return {
      tier: 4, action: reveal ? 'reveal' : 'flag', targets: reveal ? safe : mines, sourceCells,
      reason: `将各片边界与自由环合计为剩余 ${remaining} 枚雷，所有合法布局中，目标环均${reveal ? '安全' : '有雷'}。`,
    }
  }
  if (!allowGuess) return null
  const risk = probability(lowest, allBoards)
  return {
    tier: 'prob', action: 'guess', targets: [best], sourceCells, probability: risk,
    reason: `当前无纯逻辑确定解，第 ${best + 1} 环踩雷风险最低（${formatGuessRisk(risk)}）。`,
  }
}

export function enumerationHint(
  components: Component[], hidden: number[], remaining: number | undefined, allowGuess: boolean,
): Hint | null {
  if (remaining === 0 || remaining === hidden.length) {
    const reveal = remaining === 0
    return {
      tier: 4, action: reveal ? 'reveal' : 'flag', targets: hidden, sourceCells: [],
      reason: reveal
        ? '全盘雷数已标齐，所有未标环都可揭开。'
        : `全盘还剩 ${remaining} 枚雷，恰好等于未标环数，全部应插旗。`,
    }
  }
  const models: Models[] = []
  let truncated = false, localHint: DeterministicHint | null = null
  for (const component of components) {
    const model = enumerate(component)
    if (model.truncated) { truncated = true; continue }
    if (!model.solutions) return null
    models.push(model)
    const safe: number[] = [], mines: number[] = []
    model.variables.forEach((id, i) => {
      const count = model.mined[i].reduce((sum, n) => sum + n, 0)
      if (count === 0) safe.push(id)
      if (count === model.solutions) mines.push(id)
    })
    const reveal = safe.length > 0
    if ((reveal || mines.length) && (!localHint || (reveal && localHint.action === 'flag'))) {
      localHint = {
        tier: 4, action: reveal ? 'reveal' : 'flag',
        targets: (reveal ? safe : mines).sort((a, b) => a - b), sourceCells: component.clues.map(c => c.id),
        reason: `回溯核对这片边界的 ${model.solutions} 种合法布局，目标环在每种布局中都${reveal ? '安全' : '有雷'}。`,
      }
    }
  }
  if (localHint) return localHint
  if (truncated || remaining === undefined) return null
  const sourceCells = components.flatMap(part => part.clues.map(c => c.id)).sort((a, b) => a - b)
  return coupledHint(models, hidden, remaining, sourceCells, allowGuess)
}

export function conflictedRisks(truncatedComponents = 0): RiskMapResult {
  return { cellRisks: new Map(), cellEvidence: new Map(), seaRisk: null, truncatedComponents, hasConflict: true }
}

export function enumerationRiskMap(
  components: Component[], hidden: number[], remaining: number | undefined, cellRisks: Map<number, number>,
  cellEvidence: Map<number, CellEvidence> = new Map(), priors?: readonly number[],
): RiskMapResult {
  function record(id: number, evidence: CellEvidence) {
    cellEvidence.set(id, evidence)
    cellRisks.set(id, probability(evidence.mineSolutions, evidence.totalSolutions))
  }

  function recordSea(ids: number[], mineSolutions: bigint, totalSolutions: bigint) {
    const evidence: CellEvidence = { source: 'sea', componentSize: 0, mineSolutions, totalSolutions }
    const risk = probability(mineSolutions, totalSolutions)
    for (const id of ids) {
      cellEvidence.set(id, evidence)
      if (risk === 0 || risk === 1) cellRisks.set(id, risk)
    }
    return risk
  }

  if (!components.length) {
    let seaRisk: number | null = null
    if (remaining !== undefined && hidden.length) {
      const k = Math.min(remaining, hidden.length - remaining)
      // Only the final binomial is needed when there are no frontiers to couple.
      let total = 1n
      for (const count of binomialRow(hidden.length, k)) total = count
      seaRisk = recordSea(hidden, total * BigInt(remaining) / BigInt(hidden.length), total)
    }
    return { cellRisks, cellEvidence, seaRisk, truncatedComponents: 0, hasConflict: false }
  }
  const models: Models[] = []
  const seaCount = hidden.length - components.reduce((sum, part) => sum + part.variables.length, 0)
  let truncatedComponents = 0, truncatedMin = 0, truncatedMax = 0
  let impossible = false
  for (const part of components) {
    const model = enumerate(part, remaining === undefined ? priors : undefined)
    if (model.truncated) {
      truncatedComponents++
      // Each clue bounds the component total even when its assignments cannot be counted.
      let min = 0, max = part.variables.length
      for (const clue of part.clues) {
        min = Math.max(min, clue.remaining)
        max = Math.min(max, part.variables.length - clue.unknown.length + clue.remaining)
      }
      if (min > max) impossible = true
      truncatedMin += min
      truncatedMax += max
    } else {
      models.push(model)
    }
  }
  if (impossible || models.some(model => !model.solutions)) return conflictedRisks(truncatedComponents)

  let seaRisk: number | null = null
  if (remaining !== undefined && truncatedMin === truncatedMax) {
    // If the skipped components have a proved fixed mine total, their unknown multiplicity
    // is a common factor of each completion of the other components and cancels in every ratio.
    if (remaining < truncatedMin) return conflictedRisks(truncatedComponents)
    const counts = coupledCounts(models, seaCount, remaining - truncatedMin)
    if (!counts) return conflictedRisks(truncatedComponents)
    for (const model of models) {
      for (const id of model.variables) record(id, { source: 'coupled', componentSize: model.variables.length,
        mineSolutions: counts.minedBoards.get(id)!, totalSolutions: counts.allBoards })
    }
    if (seaCount && !truncatedComponents) {
      seaRisk = recordSea(hidden.filter(id => !counts.minedBoards.has(id)), counts.seaMined, counts.allBoards)
    }
  } else {
    if (remaining !== undefined) {
      // A superset of the possible mine counts in the skipped components suffices
      // to prove a conflict when even that superset cannot complete the total.
      let ways = [1n]
      for (const model of models) ways = convolve(ways, model.ways.map(BigInt), remaining)
      if (!ways.some((count, k) => count && remaining - k >= truncatedMin && remaining - k <= truncatedMax + seaCount)) {
        return conflictedRisks(truncatedComponents)
      }
    }
    for (const model of models) {
      const first = model.ways.findIndex(n => n > 0)
      model.variables.forEach((id, i) => {
        const mined = model.mined[i]
        // With a total but uncertain outside weights, publish a local fraction only
        // if it holds at every supported mine count. Products fit SOLUTION_LIMIT².
        if (remaining !== undefined && !model.ways.every((ways, k) => mined[k] * model.ways[first] === mined[first] * ways)) return
        const mineSolutions = mined.reduce((sum, count) => sum + count, 0)
        record(id, { source: 'component', componentSize: model.variables.length,
          mineSolutions: BigInt(mineSolutions), totalSolutions: BigInt(model.solutions) })
        // Without a mine total, independent cells with prior p weight each solution by
        // Π p or (1 − p). Equal counting would assume p = ½ and overrate many-mine layouts.
        if (model.minedWeight && model.weight && mineSolutions > 0 && mineSolutions < model.solutions) {
          const risk = model.minedWeight[i] / model.weight
          if (risk > 0 && risk < 1) cellRisks.set(id, risk)
        }
      })
    }
  }
  return { cellRisks, cellEvidence, seaRisk, truncatedComponents, hasConflict: false }
}
