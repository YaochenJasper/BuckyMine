import type { CellView } from './board'
import type { EndlessBoard, ShieldEvent } from './endless'
import { compactSubgraph, coordinateHash, optimalFrontierRisk } from './endlessBoard'
import type { TopologyMesh } from './fullerene'
import type { UV } from './hexMesh'
import { ChiralLattice } from './nanotube'

export const CNT_WORLD_SCALE = 0.27
const windowHeight = 18
const segmentHeight = 3
const growthMargin = 3.6
const densityAt = (h: number) => Math.min(0.23, 0.15 + Math.floor(h / 10) * 0.01)

interface Site {
  height: number
  neighbors: string[]
  mine: boolean
  clue: number
  atTopRim: boolean
}

export class EndlessCnt implements EndlessBoard {
  readonly id = 'endless-cnt'
  readonly opening: string
  status: 'ready' | 'playing' | 'lost' = 'ready'
  explosionKey: string | null = null
  shieldCount = 0
  lastShield: ShieldEvent | null = null
  hTop = 8
  maxRevealedH = 0
  archivedSafeCount = 0
  blockedFrontierKey: string | null = null
  mesh!: TopologyMesh
  keys: string[] = []

  private readonly lattice: ChiralLattice
  private readonly protectedKeys: Set<string>
  private readonly opened = new Set<string>()
  private readonly flags = new Set<string>()
  // Only archived flags on bonds crossing the lower rim survive. They still
  // contribute to the original public numbers on the new bottom row.
  private seamFlags = new Set<string>()
  private sites = new Map<string, Site>()

  constructor(private readonly seed: number, n = 12, m = 0) {
    this.lattice = new ChiralLattice(n, m)
    const centers = this.lattice.centers(0, this.hTop)
    // A bottom-row opening on the +Z wall, visible in the initial orbit.
    const score = ([u, v]: UV) => {
      const angle = 2 * Math.PI * u / this.lattice.period + Math.atan2(3, 1)
      return (1 - Math.cos(angle)) + this.lattice.height(v) ** 2
    }
    const [u, v] = centers.reduce((a, b) => score(a) <= score(b) ? a : b)
    this.opening = this.lattice.key(u, v)
    this.protectedKeys = new Set([this.opening, ...this.neighborPoints(u, v).map(([a, b]) => this.lattice.key(a, b))])
    this.buildWindow(centers)
  }

  get density() { return densityAt(this.maxRevealedH) }
  get revealedCount() { return this.archivedSafeCount + this.opened.size }
  get growthBlocked() { return this.blockedFrontierKey !== null }

  private neighborPoints(u: number, v: number): UV[] {
    return this.lattice.neighborOffsets.map(([du, dv]): UV => [this.lattice.wrap(u + du), v + dv])
      .filter(([, h]) => h >= 0)
  }

  /** The public prior of a mine at (u, v), matching the draw in isMine. */
  private minePrior(u: number, v: number) {
    return this.protectedKeys.has(this.lattice.key(u, v)) ? 0 : densityAt(this.lattice.height(v))
  }

  private isMine(u: number, v: number) {
    return !this.protectedKeys.has(this.lattice.key(u, v))
      && coordinateHash(this.seed, u, v) < densityAt(this.lattice.height(v))
  }

  private buildWindow(centers: UV[]) {
    const sites = new Map<string, Site>()
    for (const [u, v] of centers) {
      const k = this.lattice.key(u, v), neighbors = this.neighborPoints(u, v)
      sites.set(k, {
        height: this.lattice.height(v), mine: this.isMine(u, v),
        neighbors: neighbors.map(([a, b]) => this.lattice.key(a, b)),
        clue: neighbors.filter(([a, b]) => this.isMine(a, b)).length,
        atTopRim: neighbors.some(([, b]) => this.lattice.height(b) >= this.hTop),
      })
    }
    this.sites = sites
    this.keys = [...sites.keys()]
    const radius = this.lattice.circumference * CNT_WORLD_SCALE / (Math.PI * Math.sqrt(3))
    this.mesh = this.lattice.mesh(centers, radius, CNT_WORLD_SCALE)
  }

  private isFlagged(k: string) { return this.flags.has(k) || this.seamFlags.has(k) }
  private isHidden(k: string) { return this.sites.has(k) && !this.opened.has(k) && !this.flags.has(k) }

  view(k: string): CellView {
    const site = this.sites.get(k)
    if (this.status === 'lost' && site) {
      if (k === this.explosionKey) return { state: 'exploded' }
      if (site.mine) return { state: this.flags.has(k) ? 'flaggedMine' : 'mine' }
      if (this.flags.has(k)) return { state: 'wrongFlag' }
    }
    if (site && this.opened.has(k)) return { state: 'revealed', clue: site.clue }
    return { state: this.isFlagged(k) ? 'flagged' : 'hidden' }
  }

  private fixedMine(k: string) {
    // Count *every* covered neighbor, including flags, as unknown. Equality
    // proves each mine even if the player placed a wrong flag elsewhere.
    return this.sites.get(k)!.neighbors.some(n => {
      if (!this.opened.has(n)) return false
      const clue = this.sites.get(n)!
      return clue.clue === clue.neighbors.filter(a => this.isHidden(a) || this.isFlagged(a)).length
    })
  }

  // An unresolved clue below the cut, a hidden neighbor of a surviving clue,
  // or a covered bond across the cut still needs the old material. Completely
  // untouched pockets enclosed below a solved seam may fall out of the window.
  private retirementBlocker(cut: number): string | null {
    for (const [k, site] of this.sites) {
      if (site.height >= cut) break
      if (this.opened.has(k)) {
        const hidden = site.neighbors.find(n => this.isHidden(n))
        if (hidden) return hidden
        const marked = site.neighbors.filter(n => this.isFlagged(n))
        if (marked.length !== site.clue) return marked.find(n => this.flags.has(n)) ?? k
      } else {
        const crossesCut = site.neighbors.some(n => (this.sites.get(n)?.height ?? -Infinity) >= cut)
        if (this.flags.has(k)) {
          // Freezing an unproven flag would remove the player's ability to
          // correct it if a new lower-rim clue later contradicted it.
          if (crossesCut && !this.fixedMine(k)) return k
        } else if (crossesCut || site.neighbors.some(n => this.opened.has(n))) return k
      }
    }
    return null
  }

  private grow(height: number) {
    while (this.hTop - height < growthMargin) {
      const top = this.hTop + segmentHeight, cut = Math.max(0, top - windowHeight)
      this.blockedFrontierKey = this.retirementBlocker(cut)
      if (this.growthBlocked) return
      const seamFlags = new Set<string>()
      for (const [k, site] of this.sites) {
        if (site.height >= cut) break
        if (this.opened.delete(k)) this.archivedSafeCount++
        if (this.flags.delete(k) && site.neighbors.some(n => (this.sites.get(n)?.height ?? -Infinity) >= cut)) {
          seamFlags.add(k)
        }
      }
      this.seamFlags = seamFlags
      this.hTop = top
      this.buildWindow(this.lattice.centers(cut, top))
    }
  }

  reveal(k: string): boolean {
    return this.open(k, true)
  }

  private open(k: string, playerClick: boolean): boolean {
    this.lastShield = null
    if (this.status === 'lost' || !this.sites.has(k) || this.flags.has(k)) return false
    const directClick = playerClick && this.status === 'playing' && !this.opened.has(k)
    if (this.status === 'ready') {
      if (k !== this.opening) return false
      this.status = 'playing'
    }
    let queue = [k]
    if (this.opened.has(k)) {
      const { neighbors, clue } = this.sites.get(k)!
      if (neighbors.filter(n => this.isFlagged(n)).length !== clue) return false
      queue = neighbors.filter(n => this.isHidden(n))
    }
    let changes = 0
    for (let i = 0; i < queue.length && changes < 320; i++) {
      const next = queue[i]
      if (!this.isHidden(next)) continue
      const site = this.sites.get(next)!
      if (site.atTopRim) {
        // A clue may open only after its entire neighbor ring has been grown.
        // This keeps a top-edge clue valid even if the lower frontier holds the window.
        const cut = Math.max(0, this.hTop + segmentHeight - windowHeight)
        this.blockedFrontierKey = this.retirementBlocker(cut)
        if (this.growthBlocked) continue
      }
      if (site.mine) {
        if (directClick && next === k) {
          const risk = optimalFrontierRisk(this.extractLocalSubgraph(), k)
          if (risk !== null) {
            this.toggleFlag(k)
            this.shieldCount++
            this.lastShield = { key: k, risk }
            return true
          }
        }
        this.status = 'lost'
        this.explosionKey = next
        return true
      }
      if (site.atTopRim) this.grow(site.height)
      this.opened.add(next)
      changes++
      this.maxRevealedH = Math.max(this.maxRevealedH, site.height)
      if (site.clue === 0) queue.push(...site.neighbors)
    }
    if (changes) this.grow(this.maxRevealedH)
    return changes > 0
  }

  toggleFlag(k: string) {
    this.lastShield = null
    if (this.status === 'lost' || !this.sites.has(k) || this.opened.has(k)) return false
    if (!this.flags.delete(k)) this.flags.add(k)
    if (this.growthBlocked) this.grow(this.maxRevealedH)
    return true
  }

  applyDeduction(action: 'reveal' | 'flag', keys: readonly string[]) {
    this.lastShield = null
    let changed = false
    for (const k of keys) {
      if (this.status === 'lost') break
      if (!this.isHidden(k)) continue
      const moved = action === 'flag' ? this.toggleFlag(k) : this.open(k, false)
      if (moved) changed = true
    }
    return changed
  }

  frontierKey(): string | undefined {
    if (this.blockedFrontierKey) return this.blockedFrontierKey
    for (let i = this.keys.length - 1; i >= 0; i--) {
      const k = this.keys[i]
      if (this.isHidden(k) && this.sites.get(k)!.neighbors.some(n => this.opened.has(n))) return k
    }
    return this.status === 'ready' ? this.opening : undefined
  }

  extractLocalSubgraph() {
    // Prioritize the growing tip for local L1–L4. When a lower sector holds
    // the catalyst, visit those equations first so the solver can release it.
    const keys = this.growthBlocked ? [...this.keys] : [...this.keys].reverse()
    keys.push(...this.seamFlags)
    return compactSubgraph(keys, k => {
      const site = this.sites.get(k)
      if (site) return site.neighbors
      const [u, v] = k.split(',').map(Number)
      return this.neighborPoints(u, v).map(([a, b]) => this.lattice.key(a, b))
    }, k => this.view(k), k => {
      const [u, v] = k.split(',').map(Number)
      return this.minePrior(u, v)
    })
  }
}
