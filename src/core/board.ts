export type Graph = readonly (readonly number[])[]
export type GameStatus = 'ready' | 'playing' | 'won' | 'lost'
export type CellView =
  | { state: 'revealed'; clue: number }
  | { state: 'hidden' | 'flagged' | 'exploded' | 'mine' | 'flaggedMine' | 'wrongFlag' }

export function validateMineCount(graph: Graph, mineCount: number) {
  if (!Number.isInteger(mineCount) || mineCount < 0 || mineCount >= graph.length) {
    throw new RangeError('Mine count must leave at least one safe cell')
  }
}

// The player and the verifier use the same opening, flood, flag and victory rules.
// Only the board can read its layout. Solvers receive the public cell views.
export class Board {
  private mines: ReadonlySet<number> = new Set()
  private readonly flags = new Set<number>()
  private readonly opened = new Set<number>()
  private clues: number[] = []
  private explosion: number | null = null
  private phase: GameStatus = 'ready'

  constructor(
    readonly graph: Graph,
    readonly mineCount: number,
    private readonly layout: (first: number) => ReadonlySet<number>,
  ) {
    validateMineCount(graph, mineCount)
  }
  get status() { return this.phase }
  get remainingMines() { return this.mineCount - this.flags.size }
  get revealedCount() { return this.opened.size }
  get lastRevealed() { return [...this.opened].at(-1) }
  get finished() { return this.phase === 'won' || this.phase === 'lost' }

  /** Complete the victory display after the last safe reveal. */
  flagVictoryMines() {
    if (this.phase === 'won') for (const mine of this.mines) this.flags.add(mine)
  }

  get cells(): CellView[] {
    return this.graph.map((_, id) => {
      if (this.phase === 'lost') {
        if (id === this.explosion) return { state: 'exploded' }
        if (this.mines.has(id)) return { state: this.flags.has(id) ? 'flaggedMine' : 'mine' }
        if (this.flags.has(id)) return { state: 'wrongFlag' }
      }
      if (this.opened.has(id)) return { state: 'revealed', clue: this.clues[id] }
      return { state: this.flags.has(id) ? 'flagged' : 'hidden' }
    })
  }

  toggleFlag(id: number): boolean {
    if (this.finished || !this.graph[id] || this.opened.has(id)) return false
    if (!this.flags.delete(id)) this.flags.add(id)
    return true
  }

  applyDeduction(action: 'reveal' | 'flag', targets: readonly number[]): boolean {
    let changed = false
    for (const id of targets) {
      if (this.finished) break
      // A preceding target may have flooded this cell. Opening it again would chord a clue.
      if (this.opened.has(id) || this.flags.has(id)) continue
      const moved = action === 'reveal' ? this.reveal(id) : this.toggleFlag(id)
      if (moved) changed = true
    }
    return changed
  }

  private placeMines(first: number) {
    this.mines = this.layout(first)
    this.clues = this.graph.map(neighbors => neighbors.filter(n => this.mines.has(n)).length)
    this.phase = 'playing'
  }

  reveal(id: number): boolean {
    if (this.finished || !this.graph[id] || this.flags.has(id)) return false
    if (this.phase === 'ready') this.placeMines(id)
    let queue = [id]
    if (this.opened.has(id)) {
      const neighbors = this.graph[id], clue = this.clues[id]
      if (!clue || neighbors.filter(n => this.flags.has(n)).length !== clue) return false
      queue = neighbors.filter(n => !this.flags.has(n) && !this.opened.has(n))
    }
    if (!queue.length) return false
    for (let head = 0; head < queue.length; head++) {
      const current = queue[head]
      if (this.flags.has(current) || this.opened.has(current)) continue
      if (this.mines.has(current)) {
        this.explosion = current
        this.phase = 'lost'
        return true
      }
      this.opened.add(current)
      if (this.clues[current] === 0) queue.push(...this.graph[current])
    }
    if (this.opened.size === this.graph.length - this.mineCount) this.phase = 'won'
    return true
  }
}
