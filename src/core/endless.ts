import type { CellView, Graph } from './board'

/** Solver IDs are valid only for this snapshot. World keys survive streaming and growth. */
export interface LocalSubgraph {
  keys: string[]
  graph: Graph
  cells: CellView[]
  /** Public mine density at each key, from the board's density schedule. */
  priors?: number[]
}

export interface ShieldEvent {
  key: string
  risk: number
}

export interface EndlessBoard {
  readonly id: 'endless-graphene' | 'endless-cnt'
  readonly opening: string
  readonly status: 'ready' | 'playing' | 'lost'
  readonly revealedCount: number
  readonly explosionKey: string | null
  readonly shieldCount: number
  readonly lastShield: ShieldEvent | null
  view(key: string): CellView
  reveal(key: string): boolean
  toggleFlag(key: string): boolean
  applyDeduction(action: 'reveal' | 'flag', keys: readonly string[]): boolean
  extractLocalSubgraph(): LocalSubgraph
}
