import type { LocalSubgraph } from '../core/endless'
import { EndlessCnt } from '../core/endlessCnt'
import { EndlessGraphene } from '../core/endlessGraphene'
import { computeRiskMap, findHint, formatGuessRisk, type Hint, type RiskMapResult } from '../core/solver'

export type EndlessModel = 'endless-graphene' | 'endless-cnt'
export interface WorldHint {
  targets: readonly string[]
  sourceCells: readonly string[]
  action: Hint['action']
}

/** Keep a solver result attached to the coordinates on which it was proved. */
export class EndlessSession {
  readonly board: EndlessGraphene | EndlessCnt
  private local!: LocalSubgraph
  private readonly ids = new Map<string, number>()
  private risks: RiskMapResult | null = null

  constructor(id: EndlessModel, seed: number, n: number, m: number) {
    this.board = id === 'endless-graphene' ? new EndlessGraphene(seed) : new EndlessCnt(seed, n, m)
    this.refresh()
  }

  refresh() {
    this.local = this.board.extractLocalSubgraph()
    this.ids.clear()
    this.local.keys.forEach((key, id) => this.ids.set(key, id))
    this.risks = null
  }

  riskMap() {
    return this.risks ??= computeRiskMap(this.local.graph, this.local.cells, undefined, this.local.priors)
  }

  riskColors(map: RiskMapResult) {
    return new Map(Array.from(map.cellRisks, ([id, p]) => [this.local.keys[id], p]))
  }

  isFrontier(key: string) {
    const id = this.ids.get(key)
    return id !== undefined && this.local.cells[id].state === 'hidden'
      && this.local.graph[id].some(n => this.local.cells[n].state === 'revealed')
  }

  frontiers() {
    if (this.board.status === 'ready') return [this.board.opening]
    if (this.board.id === 'endless-cnt' && this.board.blockedFrontierKey) return [this.board.blockedFrontierKey]
    return this.local.keys.filter(key => this.isFrontier(key))
  }

  riskAt(key: string) {
    const id = this.ids.get(key)
    return id === undefined ? undefined : this.risks?.cellRisks.get(id)
  }

  evidenceAt(key: string) {
    const id = this.ids.get(key)
    return id === undefined ? undefined : this.risks?.cellEvidence.get(id)
  }

  marks(hint: Hint): WorldHint {
    return {
      action: hint.action,
      targets: hint.targets.map(id => this.local.keys[id]),
      sourceCells: hint.sourceCells.map(id => this.local.keys[id]),
    }
  }

  hint(): Hint | null {
    const { graph, cells, keys } = this.local
    const map = this.riskMap()
    if (map.hasConflict) return null
    const hint = findHint(graph, cells, undefined)
    if (hint) {
      const coord = (n: string) => '(' + keys[Number(n) - 1] + ')'
      return {
        ...hint,
        reason: hint.reason.replace(/第 (\d+(?:、\d+)*)( 等 \d+)? 环/g,
          (_, refs: string, more?: string) => '环 ' + refs.split('、').map(coord).join('、') + (more ? more + ' 个环' : ''))
          .replace(/R(\d+)/g, (_, n: string) => 'R' + coord(n)),
        equation: hint.equation?.replace(/([Rx])(\d+)/g, (_, symbol: string, n: string) => symbol + coord(n)),
      }
    }
    let best = -1, probability = 1
    for (const [id, p] of map.cellRisks) {
      if (p < probability && this.isFrontier(keys[id])) { best = id; probability = p }
    }
    if (best < 0) return null
    return {
      tier: 'prob', action: 'guess', probability, targets: [best], sourceCells: [],
      reason: '当前没有确定着法。局部枚举中，环 (' + keys[best] + ') 的踩雷风险为 ' + formatGuessRisk(probability) + '。',
    }
  }
}
