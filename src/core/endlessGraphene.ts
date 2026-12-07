import type { CellView } from './board'
import type { EndlessBoard, ShieldEvent } from './endless'
import { compactSubgraph, coordinateHash, optimalFrontierRisk } from './endlessBoard'

export const CHUNK_SIZE = 8
export const GRAPHENE_FLOOD_LIMIT = 320
const offsets = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]] as const
const hidden = 0, flag = 1, revealed = 2

function distance(q: number, r: number) {
  return Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r))
}

function coordinates(key: string): [number, number] {
  const split = key.indexOf(',')
  return [Number(key.slice(0, split)), Number(key.slice(split + 1))]
}

function validKey(key: string) {
  const [q, r] = coordinates(key)
  return Number.isSafeInteger(q) && Number.isSafeInteger(r) && key === `${q},${r}`
}

export function grapheneNeighbors(key: string): string[] {
  const [q, r] = coordinates(key)
  return offsets.map(([dq, dr]) => `${q + dq},${r + dr}`)
}

export function grapheneDensity(d: number) {
  return Math.min(0.21, (15 + Math.floor(d / 12)) / 100)
}

/** The public prior of a mine at (q, r). The opening ring and its neighbors are always safe. */
export function grapheneMinePrior(q: number, r: number) {
  const d = distance(q, r)
  return d > 1 ? grapheneDensity(d) : 0
}

export function grapheneMine(seed: number, q: number, r: number) {
  const d = distance(q, r)
  return d > 1 && coordinateHash(seed, q, r) < grapheneDensity(d)
}

function location(q: number, r: number) {
  const x = Math.floor(q / CHUNK_SIZE), y = Math.floor(r / CHUNK_SIZE)
  return { chunkKey: `${x},${y}`, index: (r - y * CHUNK_SIZE) * CHUNK_SIZE + (q - x * CHUNK_SIZE) }
}

export class EndlessGraphene implements EndlessBoard {
  readonly id = 'endless-graphene'
  readonly opening = '0,0'
  shieldCount = 0
  lastShield: ShieldEvent | null = null
  private phase: 'ready' | 'playing' | 'lost' = 'ready'
  private explosion: string | null = null
  private count = 0
  private points = 0
  private farthest = 0
  private readonly chunks = new Map<string, { cells: Uint8Array; used: number }>()
  private readonly activeClues = new Set<string>()

  constructor(readonly seed: number) {}
  get status() { return this.phase }
  get explosionKey() { return this.explosion }
  get revealedCount() { return this.count }
  get score() { return this.points }
  get maxDistance() { return this.farthest }
  get chunkCount() { return this.chunks.size }

  private state(key: string) {
    const { chunkKey, index } = location(...coordinates(key))
    return this.chunks.get(chunkKey)?.cells[index] ?? hidden
  }

  private store(key: string, state: number) {
    const { chunkKey, index } = location(...coordinates(key))
    let chunk = this.chunks.get(chunkKey)
    if (!chunk) {
      chunk = { cells: new Uint8Array(CHUNK_SIZE * CHUNK_SIZE), used: 0 }
      this.chunks.set(chunkKey, chunk)
    }
    if (chunk.cells[index] === hidden) chunk.used++
    if (state === hidden) chunk.used--
    chunk.cells[index] = state
    if (!chunk.used) this.chunks.delete(chunkKey)
  }

  view(key: string): CellView {
    const state = this.state(key)
    if (this.explosion !== null) {
      if (key === this.explosion) return { state: 'exploded' }
      const [q, r] = coordinates(key), [a, b] = coordinates(this.explosion)
      if (distance(q-a, r-b) <= 2) {
        if (grapheneMine(this.seed, q, r)) return { state: state === flag ? 'flaggedMine' : 'mine' }
        if (state === flag) return { state: 'wrongFlag' }
      }
    }
    if (state >= revealed) return { state: 'revealed', clue: state - revealed }
    return { state: state === flag ? 'flagged' : 'hidden' }
  }

  // A fully marked, incorrect clue must remain visible so the solver can report
  // the conflict. Retiring a clue only when the flags satisfy it keeps the
  // compact graph exact without scanning the explored interior.
  private refreshClue(key: string) {
    const state = this.state(key)
    if (state < revealed) return
    let flags = 0
    for (const neighbor of grapheneNeighbors(key)) {
      const adjacent = this.state(neighbor)
      if (adjacent === hidden) {
        this.activeClues.add(key)
        return
      }
      if (adjacent === flag) flags++
    }
    if (state - revealed === flags) this.activeClues.delete(key)
    else this.activeClues.add(key)
  }

  toggleFlag(key: string) {
    this.lastShield = null
    if (this.phase === 'lost' || !validKey(key) || (this.phase === 'ready' && key === this.opening)) return false
    const state = this.state(key)
    if (state >= revealed) return false
    this.store(key, state === flag ? hidden : flag)
    for (const neighbor of grapheneNeighbors(key)) this.refreshClue(neighbor)
    return true
  }

  reveal(key: string) {
    return this.open(key, true)
  }

  private open(key: string, playerClick: boolean) {
    this.lastShield = null
    if (this.phase === 'lost' || !validKey(key) || (this.phase === 'ready' && key !== this.opening)) return false
    const state = this.state(key)
    if (state === flag) return false
    const directClick = playerClick && this.phase === 'playing' && state === hidden
    let queue = [key]
    if (state >= revealed) {
      const near = grapheneNeighbors(key)
      if (near.filter(n => this.state(n) === flag).length !== state - revealed) return false
      queue = near.filter(n => this.state(n) === hidden)
    }
    if (!queue.length) return false
    this.phase = 'playing'
    const touched = new Set<string>(), queued = new Set(queue)
    let opened = 0
    for (let head = 0; head < queue.length && opened < GRAPHENE_FLOOD_LIMIT; head++) {
      const cell = queue[head]
      if (this.state(cell) !== hidden) continue
      const [q, r] = coordinates(cell)
      if (grapheneMine(this.seed, q, r)) {
        if (directClick && cell === key) {
          const risk = optimalFrontierRisk(this.extractLocalSubgraph(), key)
          if (risk !== null) {
            this.toggleFlag(key)
            this.shieldCount++
            this.lastShield = { key, risk }
            return true
          }
        }
        this.phase = 'lost'
        this.explosion = cell
        break
      }
      const clue = offsets.reduce((sum, [a, b]) => sum + Number(grapheneMine(this.seed, q + a, r + b)), 0)
      this.store(cell, revealed + clue)
      this.count++
      opened++
      const d = distance(q, r)
      this.farthest = Math.max(this.farthest, d)
      this.points += 10 * (1 + Math.floor(d / 12))
      touched.add(cell)
      for (const neighbor of grapheneNeighbors(cell)) {
        touched.add(neighbor)
        if (!clue && !queued.has(neighbor)) {
          queue.push(neighbor)
          queued.add(neighbor)
        }
      }
    }
    for (const cell of touched) this.refreshClue(cell)
    return true
  }

  applyDeduction(action: 'reveal' | 'flag', keys: readonly string[]) {
    this.lastShield = null
    let changed = false
    for (const key of keys) {
      if (this.phase === 'lost') break
      if (this.state(key) !== hidden) continue
      if (action === 'reveal' ? this.open(key, false) : this.toggleFlag(key)) changed = true
    }
    return changed
  }

  nearestFrontier(fromKey: string): string | null {
    if (this.phase === 'lost') return null
    if (this.phase === 'ready') return this.opening
    const [q, r] = coordinates(fromKey)
    let nearest: string | null = null, best = Infinity
    for (const clue of this.activeClues) {
      for (const neighbor of grapheneNeighbors(clue)) {
        if (this.state(neighbor) !== hidden) continue
        const [a, b] = coordinates(neighbor), d = distance(a-q, b-r)
        if (d < best) { nearest = neighbor; best = d }
      }
    }
    return nearest
  }

  extractLocalSubgraph() {
    const keys = new Set(this.activeClues)
    for (const clue of this.activeClues) {
      for (const neighbor of grapheneNeighbors(clue)) {
        if (this.state(neighbor) < revealed) keys.add(neighbor)
      }
    }
    return compactSubgraph([...keys], grapheneNeighbors, key => this.view(key), key => grapheneMinePrior(...coordinates(key)))
  }
}
