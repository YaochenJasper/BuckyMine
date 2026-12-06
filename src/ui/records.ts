export interface LocalRecord {
  bestMs: number | null
  wins: number
  games: number
}

const storageKey = 'buckymine.records.v1'
interface EndlessRecord { score: number; height: number; rings: number }
type Records = Record<string, Partial<LocalRecord & EndlessRecord>>
let records: Records = {}
let memoryOnly = false

function load() {
  if (!memoryOnly) {
    try {
      const raw = localStorage.getItem(storageKey)
      const saved = raw && JSON.parse(raw)
      if (!raw) records = {}
      else if (saved && typeof saved === 'object' && !Array.isArray(saved)) records = saved
    } catch { /* The current session's records remain available. */ }
  }
  return records
}

function save(key: string, entry: LocalRecord | EndlessRecord) {
  records[key] = entry
  if (!memoryOnly) {
    try { localStorage.setItem(storageKey, JSON.stringify(records)) }
    catch { memoryOnly = true }
  }
}

const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0

export function getRecord(key: string): LocalRecord {
  const entry = load()[key]
  return {
    bestMs: isCount(entry?.bestMs) ? entry.bestMs : null,
    wins: isCount(entry?.wins) ? entry.wins : 0,
    games: isCount(entry?.games) ? entry.games : 0,
  }
}

export function recordStart(key: string) {
  const entry = getRecord(key)
  entry.games++
  save(key, entry)
}

export function recordWin(key: string, manualMs: number | null) {
  const entry = getRecord(key)
  const personalBest = manualMs !== null && (entry.bestMs === null || manualMs < entry.bestMs)
  if (personalBest) entry.bestMs = manualMs
  entry.wins++
  save(key, entry)
  return personalBest
}

export function getEndlessRecord(key: string): EndlessRecord {
  const entry = load()[key]
  return {
    score: isCount(entry?.score) ? entry.score : 0,
    height: typeof entry?.height === 'number' && Number.isFinite(entry.height) && entry.height >= 0 ? entry.height : 0,
    rings: isCount(entry?.rings) ? entry.rings : 0,
  }
}

export function recordExploration(key: string, score: number, height: number, rings: number) {
  const best = getEndlessRecord(key)
  if (score <= best.score && height <= best.height && rings <= best.rings) return
  save(key, { score: Math.max(best.score, score), height: Math.max(best.height, height), rings: Math.max(best.rings, rings) })
}
