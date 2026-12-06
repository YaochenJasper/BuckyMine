import { Board, type Graph } from './board'
import { generateMines, type GameMode, type GenerationMeta, type MineStrategy } from './generator'

export type { CellView, GameStatus, Graph } from './board'
export type { GameMode, GenerationMeta, MineStrategy } from './generator'

export class Minesweeper extends Board {
  readonly mode: GameMode
  private generation?: GenerationMeta

  constructor(graph: Graph, mineCount: number, readonly seed: number, options: { mode?: GameMode; strategy?: MineStrategy } = {}) {
    const mode = options.mode ?? 'no-guess'
    const strategy = options.strategy ?? 'dispersed'
    super(graph, mineCount, first => {
      const { mines, meta } = generateMines(graph, mineCount, first, seed, mode, undefined, strategy)
      this.generation = meta
      return mines
    })
    this.mode = mode
  }

  get generationMeta() { return this.generation }
}
