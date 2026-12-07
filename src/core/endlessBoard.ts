import type { CellView } from './board'
import type { LocalSubgraph } from './endless'
import { computeRiskMap } from './solver'

/** Evaluate the visible position before a direct click changes any clue or flag. */
export function optimalFrontierRisk({ graph, cells, keys, priors }: LocalSubgraph, key: string): number | null {
  const id = keys.indexOf(key)
  if (cells[id]?.state !== 'hidden' || !graph[id].some(n => cells[n].state === 'revealed')) return null
  const { cellRisks, cellEvidence, hasConflict } = computeRiskMap(graph, cells, undefined, priors)
  const risk = cellRisks.get(id)
  if (hasConflict || cellEvidence.get(id)?.source !== 'component' || risk === undefined || risk === 0 || risk === 1) return null
  for (const other of cellRisks.values()) {
    if (other === 0 || risk - other > 1e-9) return null
  }
  return risk
}

// MurmurHash3's 32-bit block mix and final avalanche. Include the high words so
// panning more than 2^32 lattice units does not reproduce the same landscape.
function mix(hash: number, word: number) {
  const a = Math.imul(word, 0xcc9e2d51)
  const b = Math.imul((a << 15) | (a >>> 17), 0x1b873593)
  const c = hash ^ b
  return (Math.imul((c << 13) | (c >>> 19), 5) + 0xe6546b64) | 0
}

export function coordinateHash(seed: number, q: number, r: number) {
  const word = 0x100000000
  let h = mix(seed, q)
  h = mix(h, Math.floor(q / word))
  h = mix(h, r)
  h = mix(h, Math.floor(r / word)) ^ 16
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 0) / word
}

// The caller includes every hidden/flagged neighbor of each supplied clue.
// Missing revealed neighbors cannot change that clue's constraint.
export function compactSubgraph(
  keys: string[], neighbors: (key: string) => readonly string[], view: (key: string) => CellView,
  density?: (key: string) => number,
): LocalSubgraph {
  const indices = new Map(keys.map((key, i) => [key, i]))
  const graph = keys.map(key => {
    const row: number[] = []
    for (const neighbor of neighbors(key)) {
      const index = indices.get(neighbor)
      if (index !== undefined) row.push(index)
    }
    return row
  })
  return { keys, graph, cells: keys.map(view), ...(density && { priors: keys.map(density) }) }
}
