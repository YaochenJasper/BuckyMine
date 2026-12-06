import './style.css'
import type { AtlasId } from '../core/atlas'
import { RandomAtlasTour } from '../core/atlasRandom'
import { conwayBoardParameters, topologyPresets, type Difficulty, type ModelId, type TopologyMesh } from '../core/topologies'
import { generateConway, randomConwayRecipe } from '../core/conway'
import { applyStoneWales, supportsStoneWales } from '../core/stoneWales'
import { describeChiralVector, legalChiralVectors, nanotubeMines, nanotubeOpening } from '../core/nanotube'
import { Minesweeper, type GameMode, type GameStatus } from '../core/game'
import { computeRiskMap, findHint, formatGuessRisk, type CellEvidence, type Hint, type RiskMapResult } from '../core/solver'
import { BoardScene } from './scene'
import { isFrontier } from './cage'
import { BoardAudio } from './audio'
import { ChiralPicker } from './chiralPicker'
import { getEndlessRecord, getRecord, recordExploration, recordStart, recordWin } from './records'
import { EndlessSession, type EndlessModel, type WorldHint } from './endlessSession'
import { markAtlasSelection, populateAtlas } from './atlasGallery'
import { ConwayStudio, showRingCensus } from './conwayStudio'

type DemoPhase = 'idle' | 'preview' | 'apply' | 'paused' | 'stopped' | 'won' | 'lost'
const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const modelButtons = document.querySelectorAll<HTMLButtonElement>('#model [data-model]')
const levels = document.querySelectorAll<HTMLButtonElement>('#difficulty [data-level]')
const panelToggles = document.querySelectorAll<HTMLButtonElement>('[aria-controls="settings-panel"]')
const drawer = get('settings-panel'), toast = get('message-bar')
const gallery = get<HTMLDialogElement>('atlas-gallery'), atlasGroups = get('atlas-groups'), tour = new RandomAtlasTour()
const unroll = get<HTMLInputElement>('unroll'), unrollValue = get<HTMLOutputElement>('unroll-value')
const seedBox = get<HTMLInputElement>('seed'), clock = get('clock')
const revealButton = get<HTMLButtonElement>('mode-reveal'), flagButton = get<HTMLButtonElement>('mode-flag')
const hintButton = get<HTMLButtonElement>('hint'), demoButton = get<HTMLButtonElement>('demo')
const heatButton = get<HTMLButtonElement>('heatmap'), locateButton = get<HTMLButtonElement>('locate')
const riskReadout = get('risk-readout'), conflict = get('flag-conflict')
const sound = new BoardAudio(), soundButton = get<HTMLButtonElement>('sound')
const phases: Record<GameStatus, string> = { ready: '待开局', playing: '排雷中', won: '已通关', lost: '已触雷' }
const tierNames = { 1: 'L1 直推', 2: 'L2 差分', 3: 'L3 高斯消元', 4: 'L4 回溯枚举' }
const cellNames = { hidden: '未揭开', flagged: '已插旗', mine: '有雷', exploded: '触雷', flaggedMine: '雷位标记正确', wrongFlag: '错旗' }
function randomSeed(previous?: number) {
  const next = crypto.getRandomValues(new Uint32Array(1))[0]
  return next === previous ? (next + 1) >>> 0 : next
}
const cycleMs = 520, previewMs = 370
let seed = randomSeed()
let rules: GameMode = 'no-guess', difficulty: Difficulty = 'standard'
let vector = describeChiralVector(12, 0)
let selected: ModelId | EndlessModel = 'c60'
let endless: EndlessSession | null = null
let worldHover: string | null = null
let activeRecipe = 'ctC', swSteps = 0
let baseTopology = topologyPresets.c60.create(), topology = baseTopology
let canRotateBond = supportsStoneWales(baseTopology)
let studio: ConwayStudio | undefined
let game = makeGame(), visible = game.cells
let heatEnabled = false, riskMap: RiskMapResult | null = null
let flagMode = false, hover: number | null = null, firstRing: number | null = null
let started: number | null = null, timer: number | undefined
let demoPhase: DemoPhase = 'idle', demoSteps = 0, demoMaxTier = 0
let usedDemo = false
let demoTimer: number | undefined
let scene: BoardScene | undefined, picker: ChiralPicker | undefined
let opener: HTMLButtonElement | undefined, hasNote = false

function parametersForMesh() {
  const id = topology.meta.id
  return id === 'conway' ? conwayBoardParameters(topology, activeRecipe) : topologyPresets[id]
}

function makeGame() {
  const mines = topology.meta.id === 'nanotube' ? nanotubeMines(topology.faces.length) : parametersForMesh().mines
  const strategy = swSteps || topology.meta.id === 'conway' ? 'mixed' : 'dispersed'
  return new Minesweeper(topology.faces.map(f => f.neighbors), mines[difficulty], seed, { mode: rules, strategy })
}

function phaseNow() { return endless?.board.status ?? game.status }
function finished() { return endless ? endless.board.status === 'lost' : game.finished }

function clearHighlights() {
  if (endless) scene?.showEndless(null)
  else scene?.show(visible, null)
}

function setPanel(open: boolean, trigger?: HTMLButtonElement) {
  if (open && trigger) opener = trigger
  drawer.inert = !open
  for (const button of panelToggles) button.setAttribute('aria-expanded', String(open))
  updateToast()
  if (open) {
    if (trigger?.id === 'adjust-chiral') drawer.querySelector('.drawer-body')!.scrollTop = 0
    get('close-settings').focus({ preventScroll: true })
  }
}

function closePanel() {
  setPanel(false)
  opener?.focus({ preventScroll: true })
}

function dismissNote() {
  hasNote = false
  updateToast()
}

function updateToast() {
  get('deduction').hidden = get('close-message').hidden = !hasNote
  toast.dataset.readoutOnly = String(!hasNote)
  toast.inert = !drawer.inert || (!hasNote && riskReadout.hidden && conflict.hidden)
}

function note(text: string, hint: Hint | null = null, beat = '', personalBest = false) {
  get('message').textContent = text
  get('record-badge').hidden = !personalBest
  const equation = get('equation')
  equation.textContent = hint?.equation ?? ''
  equation.hidden = !hint?.equation
  toast.dataset.action = hint?.action ?? ''
  get('demo-beat').hidden = !beat
  get('demo-beat').textContent = beat
  const level = get('message-level')
  level.hidden = !hint
  level.textContent = hint ? (hint.tier === 'prob' ? `风险 ${formatGuessRisk(hint.probability)}` : tierNames[hint.tier]) : ''
  get('hint-legend').hidden = !hint
  get('source-key').hidden = !hint?.sourceCells.length
  if (hint) {
    const applied = demoPhase === 'apply'
    get('target-key').textContent = { reveal: applied ? '已揭开' : '可揭开', flag: applied ? '已插旗' : '应插旗', guess: '最低风险环' }[hint.action]
  }
  hasNote = true
  updateToast()
}

const shortCount = new Intl.NumberFormat('en', { notation: 'compact', maximumSignificantDigits: 3 })
const largeCount = new Intl.NumberFormat('en', { notation: 'scientific', maximumSignificantDigits: 3 })
function displayCount(n: bigint) {
  if (n < 10000n) return String(n)
  return n < 1000000000000000n ? shortCount.format(n) : largeCount.format(n)
}

function riskPercent(p: number) { return p === 0 ? '0%' : p === 1 ? '100%' : formatGuessRisk(p) }

function evidenceText(ring: string, evidence: CellEvidence, probability: number) {
  if (evidence.source === 'deterministic') {
    return `${ring} · L1–L3 逻辑确定${probability === 0 ? '安全 (0%)' : '为雷 (100%)'}`
  }
  riskReadout.title = `${evidence.totalSolutions} 个合法解，${evidence.mineSolutions} 次为雷`
  const local = `分量 ${evidence.componentSize} 环`
  const scope = evidence.source === 'sea' ? '海面基准' : evidence.source === 'component' ? local
    : `${local} · ${riskMap?.truncatedComponents ? '已计数分量耦合' : '全局耦合'}`
  return `${ring} · ${scope} · ${displayCount(evidence.totalSolutions)} 个合法解中 ${displayCount(evidence.mineSolutions)} 次为雷 → ${riskPercent(probability)}`
}

function riskText(id: number) {
  if (!riskMap || riskMap.hasConflict) return ''
  if (visible[id].state === 'flagged') return `第 ${id + 1} 环 · 已标旗，按雷计入`
  if (visible[id].state !== 'hidden') return ''
  const frontier = isFrontier(topology.faces[id], visible)
  const p = riskMap.cellRisks.get(id) ?? (frontier ? undefined : riskMap.seaRisk)
  if (p == null) return `第 ${id + 1} 环 · ${frontier ? '前沿风险' : '海面基准'}未定（枚举达上限）`
  const evidence = riskMap.cellEvidence.get(id)
  if (evidence) return evidenceText(`第 ${id + 1} 环`, evidence, p)
  const percent = riskPercent(p)
  const label = frontier ? '踩雷风险' : '海面基准'
  return `第 ${id + 1} 环 · ${label} ${percent}` + (p === 0 ? ' 确定安全' : p === 1 ? ' 确定为雷' : '')
}

function inspect(id: number | null) {
  if (endless) return
  hover = id
  riskReadout.removeAttribute('title')
  const risk = id === null ? '' : riskText(id)
  riskReadout.textContent = risk
  riskReadout.hidden = !risk
  conflict.hidden = !riskMap?.hasConflict
  updateToast()
  const face = id === null ? null : topology.faces[id]
  if (!face) {
    get('inspect').textContent = '拖动旋转，滚轮或双指缩放。'
    return
  }
  const cell = visible[face.id]
  const state = cell.state === 'revealed' ? `${cell.clue} 枚邻雷` : cellNames[cell.state]
  get('inspect').textContent = risk || `第 ${face.id + 1} 环 · ${face.vertices.length} 元环 · ${state}`
}

function inspectWorld(key: string | null) {
  worldHover = key
  if (!endless) return
  const cell = key === null ? null : endless.board.view(key)
  const ring = '环 (' + key + ')'
  let risk = ''
  riskReadout.removeAttribute('title')
  if (key !== null && riskMap && !riskMap.hasConflict) {
    if (cell?.state === 'flagged') risk = ring + ' · 已标旗，按雷计入'
    else if (cell?.state === 'hidden') {
      const p = endless.riskAt(key)
      const evidence = endless.evidenceAt(key)
      if (p !== undefined && evidence) risk = evidenceText(ring, evidence, p)
      else if (p !== undefined) risk = ring + ' · 局部踩雷风险 ' + riskPercent(p)
      else risk = ring + (endless.isFrontier(key) ? ' · 前沿风险未定' : ' · 未提供邻雷线索')
    }
  }
  riskReadout.textContent = risk
  riskReadout.hidden = !risk
  conflict.hidden = !riskMap?.hasConflict
  updateToast()
  const state = cell?.state === 'revealed' ? cell.clue + ' 枚邻雷' : cell ? cellNames[cell.state] : ''
  get('inspect').textContent = key === null ? get('camera-help').textContent : risk || ring + ' · ' + state
}

function refreshRiskMap() {
  if (endless) {
    riskMap = heatEnabled && endless.board.status === 'playing' ? endless.riskMap() : null
    scene?.setEndlessRisks(riskMap && !riskMap.hasConflict ? endless.riskColors(riskMap) : null)
    return
  }
  riskMap = heatEnabled && game.status === 'playing' ? computeRiskMap(game.graph, visible, game.mineCount) : null
  scene?.setRiskMap(riskMap && !riskMap.hasConflict ? riskMap.cellRisks : null)
}

function toggleHeatmap() {
  heatEnabled = !heatEnabled
  heatButton.setAttribute('aria-pressed', String(heatEnabled))
  refreshRiskMap()
  if (endless) inspectWorld(worldHover)
  else inspect(hover)
}

function recordKey() {
  const model = topology.meta.id
  const variant = model === 'nanotube' ? `${vector.n},${vector.m}` : model === 'conway' ? activeRecipe : '-'
  return `${model}:${variant}:${difficulty}:${rules}` + (swSteps ? ':sw' + swSteps : '')
}

function updateRecords() {
  if (endless) {
    const b = endless.board, best = getEndlessRecord(b.id), sheet = b.id === 'endless-graphene'
    get('record-first').textContent = sheet ? '最高分' : '最高层高'
    get('record-second').textContent = '最多安全环'
    get('record-best').textContent = sheet ? String(best.score) : heightText(best.height)
    get('record-wins').textContent = String(best.rings)
    get('record-wins').removeAttribute('title')
    return
  }
  get('record-first').textContent = '最佳用时'
  get('record-second').textContent = '胜场'
  const { bestMs, wins, games } = getRecord(recordKey())
  get('record-best').textContent = bestMs === null ? '—' : formatTime(bestMs) + '.' + String(bestMs % 1000).padStart(3, '0')
  get('record-wins').textContent = String(wins)
  get('record-wins').title = `已开局 ${games} 场`
}

function updateVerification() {
  const item = get('verification'), meta = game.generationMeta
  if (endless) {
    const b = endless.board
    item.dataset.state = 'endless'
    item.textContent = b.status === 'ready' ? (b.id === 'endless-cnt' ? '安全基底' : '安全原点')
      : b.id === 'endless-graphene' ? '无界晶格'
      : b.growthBlocked ? '下部前沿待解' : '管顶 h ' + heightText(b.hTop)
    item.title = b.id === 'endless-graphene' ? '六角距离每增加 12，布雷密度上升一个百分点。'
      : b.growthBlocked ? '空格定位需要清理的下部前沿，清理后继续生长。' : '靠近管顶时按手性晶格继续生长。'
    return
  }
  const state = rules === 'classic' ? 'classic' : !meta ? 'pending' : meta.verifiedNoGuess ? 'verified' : 'fallback'
  item.dataset.state = state
  item.textContent = { classic: '经典', pending: '无猜', verified: meta?.maxTierUsed ? `无猜 · L${meta.maxTierUsed}` : '无猜已验', fallback: '无猜未验证' }[state]
  if (meta && firstRing !== null) {
    const opening = `首击第 ${firstRing + 1} 环。`
    item.title = rules === 'classic' ? opening + '经典种子布局。' : opening + `尝试 ${meta.attempts} 次。` +
      (meta.verifiedNoGuess ? `最高推理层级 L${meta.maxTierUsed}。` : '已回退到经典布局，可能需要猜测。')
  } else item.title = rules === 'classic' ? '首击后按种子布雷。' : '首击后用 L1–L4 验证本局。'
}

function isRunning() { return demoPhase === 'preview' || demoPhase === 'apply' }

function updateDemoControls() {
  const running = isRunning()
  get('demo-label').textContent = running ? '暂停' : finished() ? '重播演示' : demoPhase === 'paused' ? '继续演示'
    : selected === 'endless-cnt' ? 'AI 攀爬' : 'AI 演示'
  demoButton.title = running ? '暂停演示' : finished() ? '从推荐首环重播'
    : endless ? '按局部线索推进；需探路时预告枚举风险。' : '演示逻辑排雷'
  demoButton.setAttribute('aria-pressed', String(running))
  document.getElementById('demo-glyph')!.setAttribute('href', running ? '#i-pause' : '#i-play')
  demoButton.disabled = !scene
}

function updateHUD() {
  if (endless) {
    const b = endless.board
    if (b.id === 'endless-graphene') {
      get('mines').textContent = String(b.revealedCount)
      clock.textContent = String(b.score)
      get('progress-count').textContent = String(b.maxDistance)
    } else {
      get('mines').textContent = heightText(b.maxRevealedH)
      clock.textContent = String(b.revealedCount)
      get('progress-count').textContent = Math.round(100 * b.density) + '%'
      updateTopologyCounts(b.mesh)
    }
  } else {
    get('mines').textContent = String(game.remainingMines).padStart(2, '0')
    get('progress-count').textContent = `${game.revealedCount}/${topology.faces.length - game.mineCount}`
  }
  const phase = get('phase')
  phase.dataset.phase = phaseNow()
  phase.textContent = phases[phaseNow()]
  scene?.setReady(phaseNow() === 'ready' && !gallery.open)
  const shields = get('shield-count')
  shields.hidden = !endless
  if (endless) shields.textContent = '护盾 ×' + endless.board.shieldCount
  hintButton.disabled = finished()
  locateButton.disabled = finished() || !scene
  updateVerification()
  updateDemoControls()
  if (endless) inspectWorld(worldHover)
  else inspect(hover)
}

function heightText(height: number) { return String(Number(height.toFixed(1))) }

function formatTime(ms: number) {
  const seconds = Math.floor(ms / 1000)
  return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':')
}

function updateTime(now = performance.now()) {
  clock.textContent = formatTime(started === null ? 0 : now - started)
}

function syncBoard(action: 'reveal' | 'flag', origins: readonly number[], hint: Hint | null = null) {
  const now = performance.now()
  if (started === null && game.status !== 'ready') {
    started = now
    timer = window.setInterval(updateTime, 1000)
    recordStart(recordKey())
    updateRecords()
  }
  if (game.status === 'won') game.flagVictoryMines()
  const next = game.cells
  if (game.status === 'won') sound.play('win')
  else if (game.status === 'lost') sound.play('loss')
  else if (action === 'flag') sound.play('flag')
  else {
    const opened = next.filter((cell, i) => cell.state === 'revealed' && visible[i].state !== 'revealed')
    sound.play(opened.length > 1 && opened.some(c => c.state === 'revealed' && c.clue === 0) ? 'ripple' : 'reveal')
  }
  visible = next
  scene?.show(visible, hint, undefined, origins)
  refreshRiskMap()
  updateHUD()
  if (game.finished) {
    updateTime(now)
    window.clearInterval(timer)
    const origin = game.status === 'won' ? game.lastRevealed : visible.findIndex(cell => cell.state === 'exploded')
    if (origin !== undefined && origin >= 0) scene?.playOutcome(game.status === 'won' ? 'won' : 'lost', origin)
    finishBoard(Math.round(now - started!))
  }
}

function syncEndless(action: 'reveal' | 'flag', keys: readonly string[], marks: WorldHint | null = null) {
  if (!endless) return
  const b = endless.board, lost = b.status === 'lost'
  endless.refresh()
  scene?.showEndless(marks, keys, isRunning())
  refreshRiskMap()
  recordExploration(b.id, b.id === 'endless-graphene' ? b.score : 0,
    b.id === 'endless-cnt' ? b.maxRevealedH : 0, b.revealedCount)
  updateRecords()
  if (lost) {
    window.clearTimeout(demoTimer)
    demoPhase = 'lost'
    sound.play('loss')
    if (b.explosionKey !== null) scene?.playEndlessLoss(b.explosionKey)
    const result = b.id === 'endless-cnt' ? '攀至 h ' + heightText(b.maxRevealedH) : '得分 ' + b.score
    note('已触雷。本轮揭开 ' + b.revealedCount + ' 个安全环，' + result + '。')
  } else sound.play(action === 'flag' ? 'flag' : 'reveal')
  updateHUD()
}

function actWorld(key: string, shortcutFlag: boolean) {
  if (!endless || finished()) return
  const b = endless.board, flag = shortcutFlag || flagMode
  dismissNote()
  if (!flag && b.status === 'ready' && key !== b.opening) {
    key = b.opening
    scene?.locateEndless([key])
  }
  const moved = flag ? b.toggleFlag(key) : b.reveal(key)
  if (!moved) return clearHighlights()
  const shield = b.lastShield
  syncEndless(flag || shield ? 'flag' : 'reveal', [key])
  if (shield) note(`最优探路护盾生效 · 当前无必安全格，已按最低风险 (${formatGuessRisk(shield.risk)}) 自动标雷`)
}

function setMode(flag: boolean) {
  flagMode = flag
  flagButton.setAttribute('aria-pressed', String(flag))
  revealButton.setAttribute('aria-pressed', String(!flag))
}

function pauseDemo(message: string) {
  if (!isRunning()) return
  window.clearTimeout(demoTimer)
  demoPhase = 'paused'
  clearHighlights()
  updateDemoControls()
  note(message)
}

function finishBoard(elapsedMs: number) {
  window.clearTimeout(demoTimer)
  if (isRunning() && game.status === 'won') scene?.overview()
  const hadDemo = usedDemo
  if (hadDemo) demoPhase = game.status === 'won' ? 'won' : 'lost'
  updateDemoControls()
  const result = game.status === 'won' ? `已揭开全部 ${game.revealedCount} 个安全环。` : '已触雷。划线旗为错旗，带勾为标对的雷。'
  const personalBest = game.status === 'won' && recordWin(recordKey(), hadDemo ? null : elapsedMs)
  updateRecords()
  note(result, null, hadDemo ? `演示 ${demoSteps} 步` + (demoMaxTier ? ` · L${demoMaxTier}` : '') : '', personalBest)
}

function act(id: number, shortcutFlag: boolean) {
  if (game.finished) return
  const flag = shortcutFlag || flagMode, ready = game.status === 'ready'
  dismissNote()
  const changed = flag ? game.toggleFlag(id) : game.reveal(id)
  if (!changed) {
    scene?.show(visible, null)
    return
  }
  if (ready && !flag) firstRing = id
  syncBoard(flag ? 'flag' : 'reveal', [id])
}

function chooseVector(n: number, m: number) {
  if (n !== vector.n || m !== vector.m) {
    vector = describeChiralVector(n, m)
    if (selected === 'nanotube') useBaseMesh(topologyPresets.nanotube.create(n, m))
  }
  startBoard()
}

function updateTopologyCounts(mesh: typeof topology) {
  get('vertices').textContent = String(mesh.atoms.length)
  get('edges').textContent = String(mesh.edges.length)
  get('faces').textContent = String(mesh.faces.length)
  get('euler-note').textContent = 'χ = ' + mesh.meta.eulerChi
}

function updateSpecimen() {
  const b = endless?.board, sheet = selected === 'endless-graphene', growing = selected === 'endless-cnt'
  const tube = selected === 'nanotube' || growing
  const preset = sheet ? topologyPresets.graphene : growing ? topologyPresets.nanotube : parametersForMesh()
  for (const button of modelButtons) button.setAttribute('aria-pressed', String(button.dataset.model === selected))
  const workspace = document.querySelector<HTMLElement>('.workspace')!
  workspace.dataset.boardModel = selected
  const canUnroll = selected === 'nanotube' || selected === 'mobius'
  workspace.dataset.unrollable = String(canUnroll)
  get('unroll-control').hidden = !canUnroll
  unroll.disabled = canUnroll && !topology.unroll
  get('unroll-lock').hidden = !unroll.disabled
  unroll.value = '0'
  unrollValue.value = '0%'
  unroll.setAttribute('aria-valuetext', '0% · 3D 卷曲')
  get('open-atlas').dataset.current = String(!Array.from(modelButtons).some(button => button.dataset.model === selected))
  markAtlasSelection(atlasGroups, selected)
  get('formula').classList.toggle('is-cnt', tube)
  get('formula-symbol').textContent = preset.formula[0]
  get('formula-index').textContent = sheet ? '∞' : tube ? `(${vector.n},${vector.m})` : preset.formula[1]
  const name = sheet ? '无限蜂窝晶格' : tube ? '手性碳纳米管' : preset.subtitle
  get('shape-name').textContent = name + (swSteps ? ' · SW ×' + swSteps : '')
  get('shape-name').hidden = tube && swSteps === 0
  get('topology-counts').hidden = sheet
  if (!sheet) updateTopologyCounts(b?.id === 'endless-cnt' ? b.mesh : topology)
  get('board-rings').hidden = !!b
  if (!b) showRingCensus(get('board-rings'), topology)
  get('sw-control').hidden = !!b || !canRotateBond
  get('sw-error').hidden = true
  for (const button of drawer.querySelectorAll<HTMLButtonElement>('[data-sw]')) {
    button.setAttribute('aria-pressed', String(Number(button.dataset.sw) === swSteps))
  }
  get('euler-note').title = preset.eulerNote
  get('chiral-info').hidden = get('chiral-picker').hidden = !tube
  if (tube) {
    const metal = vector.electronic === '金属性'
    get('chiral-geometry').textContent = `${vector.type.split(' ')[0]} · θ ${vector.thetaDeg.toFixed(1)}° · d ${vector.diameterNm.toFixed(2)} nm`
    get('electronic-dot').dataset.metallic = String(metal)
    get('electronic-type').textContent = vector.electronic
    get('band-gap').textContent = metal ? 'Eg = 0 eV · 零带隙' : `Eg ≈ ${vector.bandGapEv.toFixed(2)} eV`
    picker ??= new ChiralPicker(get('chiral-picker'), chooseVector)
    picker.setSelection(vector.n, vector.m)
  }
  const labels = sheet ? ['已探索环数', '得分', '距离'] : growing ? ['当前层高', '已揭环数', '实时雷密度'] : ['剩余雷数', '用时', '揭开进度']
  const meters = ['meter-first', 'meter-second', 'meter-third']
  meters.forEach((id, i) => { get(id).textContent = labels[i] })
  get('difficulty-setting').hidden = get('rules-setting').hidden = !!b
  get('camera-help').textContent = sheet ? '拖动平移，滚轮或双指缩放。首击从原点 (0,0) 展开。'
    : growing ? '左右拖动绕管旋转，上下拖动、滚轮或 W / S 升降。首击从催化基底展开。' : '拖动旋转，滚轮或双指缩放。'
  get('cage').setAttribute('aria-label', (sheet ? '无限石墨烯棋盘。' : growing ? '生长纳米管棋盘。' : '三维碳环棋盘。') + get('camera-help').textContent)
}

function startBoard() {
  window.clearTimeout(demoTimer)
  window.clearInterval(timer)
  started = firstRing = hover = null
  worldHover = null
  usedDemo = false
  riskMap = null
  demoPhase = 'idle'
  demoSteps = demoMaxTier = 0
  if (selected === 'endless-graphene' || selected === 'endless-cnt') {
    endless = new EndlessSession(selected, seed, vector.n, vector.m)
  } else {
    endless = null
    game = makeGame()
    visible = game.cells
  }
  updateSpecimen()
  if (endless) {
    scene?.setEndless(endless.board, vector.electronic === '金属性', { act: actWorld, inspect: inspectWorld })
    if (heatEnabled) refreshRiskMap()
  } else scene?.setBoard(topology, visible, selected === 'nanotube' && vector.electronic === '金属性')
  updateTime()
  setMode(false)
  seedBox.value = String(seed)
  get('seed-error').hidden = true
  for (const button of levels) button.setAttribute('aria-pressed', String(button.dataset.level === difficulty))
  get('rules-no-guess').setAttribute('aria-pressed', String(rules === 'no-guess'))
  get('rules-classic').setAttribute('aria-pressed', String(rules === 'classic'))
  updateRecords()
  updateHUD()
  dismissNote()
}

const noHint = '当前没有可确认的着法，请核对旗位。'

function previewStep() {
  if (riskMap?.hasConflict) {
    demoPhase = 'stopped'
    updateDemoControls()
    clearHighlights()
    dismissNote()
    return
  }
  const hint = endless ? endless.hint() : findHint(game.graph, visible, game.mineCount)
  if (!hint || (!endless && hint.tier === 'prob')) {
    demoPhase = 'stopped'
    updateDemoControls()
    if (endless) {
      clearHighlights()
      if (endless.riskMap().hasConflict) {
        note('当前标旗存在逻辑冲突，请核对旗位。')
        return
      }
    } else scene?.show(visible, hint)
    note('演示已停止。' + (hint?.reason ?? noHint), hint)
    return
  }
  demoPhase = 'preview'
  updateDemoControls()
  sound.play('hint')
  const marks = endless?.marks(hint)
  if (marks) scene?.showEndless(marks, [], true)
  else scene?.show(visible, hint, 260)
  note(hint.reason, hint, `第 ${demoSteps + 1} 步`)
  demoTimer = window.setTimeout(() => applyStep(hint, marks), previewMs)
}

function applyStep(hint: Hint, marks?: WorldHint) {
  if (demoPhase !== 'preview') return
  if (endless && marks) {
    const action = marks.action === 'flag' ? 'flag' : 'reveal'
    if (!endless.board.applyDeduction(action, marks.targets)) return pauseDemo('目标环已改变，演示暂停。')
    demoSteps++
    demoPhase = 'apply'
    syncEndless(action, marks.targets, marks)
    if (finished()) return
    note(hint.reason, hint, '第 ' + demoSteps + ' 步')
    demoTimer = window.setTimeout(previewStep, cycleMs - previewMs)
    return
  }
  if (hint.tier === 'prob') return
  if (!game.applyDeduction(hint.action, hint.targets)) return pauseDemo('目标环已改变，演示暂停。')
  demoSteps++
  demoMaxTier = Math.max(demoMaxTier, hint.tier)
  demoPhase = 'apply'
  syncBoard(hint.action, hint.targets, game.finished ? null : hint)
  if (game.finished) return
  note(hint.reason, hint, `第 ${demoSteps} 步`)
  demoTimer = window.setTimeout(previewStep, cycleMs - previewMs)
}

function toggleDemo() {
  if (!scene) return
  if (isRunning()) return pauseDemo('演示已暂停。')
  if (finished()) startBoard()
  if (endless) {
    if (endless.board.status === 'ready') {
      if (!endless.board.reveal(endless.board.opening)) return note('请取消首环上的标旗后开始演示。')
      demoPhase = 'apply'
      syncEndless('reveal', [endless.board.opening])
    }
    previewStep()
    return
  }
  if (game.status === 'ready') {
    const opening = topology.meta.id === 'nanotube' ? nanotubeOpening(topology) : parametersForMesh().opening
    if (!game.reveal(opening)) {
      demoPhase = 'stopped'
      updateDemoControls()
      note(`推荐首环（第 ${opening + 1} 环）已有旗。取消该旗或手动揭开首环后即可演示。`)
      return
    }
    firstRing = opening
    usedDemo = true
    demoPhase = 'apply'
    syncBoard('reveal', [opening])
    if (game.finished) return
  }
  usedDemo = true
  previewStep()
}

function locateFrontier() {
  if (!scene || finished()) return
  if (!drawer.inert) closePanel()
  pauseDemo('演示已暂停。')
  if (endless) {
    clearHighlights()
    const key = scene.locateEndless(endless.frontiers())
    note(key === null ? '当前没有可定位的未解前沿。' : '已定位' + (endless.board.status === 'ready' ? '安全首环' : '未解前沿') + ' (' + key + ')')
    return
  }
  scene.show(visible, null)
  const id = scene.locateFrontier(visible)
  if (id === null) return note('没有可定位的未标隐藏环。')
  const frontier = isFrontier(topology.faces[id], visible)
  note(`已定位第 ${id + 1} 环 · ${frontier ? '未解前沿' : '未揭开'}`)
}

function useBaseMesh(mesh: TopologyMesh) {
  baseTopology = topology = mesh
  swSteps = 0
  canRotateBond = supportsStoneWales(mesh)
}

function loadConway(recipe: string, mesh: TopologyMesh) {
  activeRecipe = recipe
  selected = 'conway'
  useBaseMesh(mesh)
  startBoard()
}

function changeBoard(steps: number, nextSeed: number) {
  try {
    topology = steps ? applyStoneWales(baseTopology, steps, nextSeed) : baseTopology
  } catch (err) {
    get('sw-error').textContent = err instanceof Error ? err.message : String(err)
    get('sw-error').hidden = false
    seedBox.value = String(seed)
    return
  }
  swSteps = steps
  seed = nextSeed
  startBoard()
}

function selectModel(id: AtlasId, restart = false) {
  if (id === selected && !restart) return
  selected = id
  swSteps = 0
  if (id !== 'endless-graphene' && id !== 'endless-cnt') {
    useBaseMesh(id === 'nanotube' ? topologyPresets.nanotube.create(vector.n, vector.m) : topologyPresets[id].create())
  }
  startBoard()
}
for (const button of modelButtons) button.addEventListener('click', () => selectModel(button.dataset.model as AtlasId))
const tabs = [get<HTMLButtonElement>('catalog-tab'), get<HTMLButtonElement>('studio-tab')]
function selectTab(synthesis: boolean) {
  tabs.forEach((tab, i) => {
    const active = (i === 1) === synthesis
    tab.setAttribute('aria-selected', String(active))
    tab.tabIndex = active ? 0 : -1
    get(tab.getAttribute('aria-controls')!).hidden = !active
  })
  if (synthesis && !studio) {
    studio = new ConwayStudio(get('conway-studio'), (recipe, mesh) => {
      gallery.close()
      loadConway(recipe, mesh)
    })
    studio.select(activeRecipe)
  }
}
tabs.forEach((tab, i) => {
  tab.addEventListener('click', () => selectTab(i === 1))
  tab.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1 - i
    selectTab(next === 1)
    tabs[next].focus()
  })
})
get('open-atlas').addEventListener('click', () => {
  setPanel(false)
  pauseDemo('演示已暂停。')
  populateAtlas(atlasGroups)
  markAtlasSelection(atlasGroups, selected)
  selectTab(selected === 'conway')
  if (selected === 'conway') studio?.select(activeRecipe)
  gallery.showModal()
  get('open-atlas').setAttribute('aria-expanded', 'true')
  scene?.setReady(false)
})
gallery.addEventListener('close', () => {
  get('open-atlas').setAttribute('aria-expanded', 'false')
  scene?.setReady(phaseNow() === 'ready')
})
get('close-atlas').addEventListener('click', () => gallery.close())
gallery.addEventListener('click', event => {
  if (event.target === gallery) { gallery.close(); return }
  const card = event.target instanceof Element && event.target.closest<HTMLButtonElement>('[data-atlas-id]')
  if (!card) return
  gallery.close()
  selectModel(card.dataset.atlasId as AtlasId)
})
get('random-atlas').addEventListener('click', () => {
  const id = tour.draw(selected)
  if (id === 'conway') {
    const recipe = randomConwayRecipe(Math.random)
    loadConway(recipe, generateConway(recipe))
    return
  }
  if (id === 'nanotube') vector = legalChiralVectors[Math.floor(Math.random() * legalChiralVectors.length)]
  selectModel(id, true)
})
function setUnroll(percent: number) {
  if (unroll.disabled) return
  unroll.valueAsNumber = percent
  unrollValue.value = percent + '%'
  unroll.setAttribute('aria-valuetext', percent + '%' + (percent === 100 ? ' · 2D 展开' : percent === 0 ? ' · 3D 卷曲' : ''))
  scene?.setUnroll(percent / 100)
}
unroll.addEventListener('input', () => setUnroll(unroll.valueAsNumber))
for (const button of levels) button.addEventListener('click', () => {
  if (difficulty === button.dataset.level) return
  difficulty = button.dataset.level as Difficulty
  startBoard()
})
for (const button of drawer.querySelectorAll<HTMLButtonElement>('[data-sw]')) {
  button.addEventListener('click', () => {
    const steps = Number(button.dataset.sw)
    if (steps !== swSteps && !endless && canRotateBond) changeBoard(steps, seed)
  })
}
for (const mode of ['no-guess', 'classic'] as const) {
  get('rules-' + mode).addEventListener('click', () => {
    if (rules === mode) return
    rules = mode
    startBoard()
  })
}
for (const button of panelToggles) button.addEventListener('click', () => setPanel(drawer.inert, button))
get('close-settings').addEventListener('click', closePanel)
for (const event of ['pointerdown', 'click']) document.addEventListener(event, e => {
  if (!drawer.inert && e.target instanceof Element && !e.target.closest('#settings-panel, [aria-controls="settings-panel"]')) setPanel(false)
}, { capture: true })
document.addEventListener('keydown', e => {
  if (gallery.open) return
  if (e.key === 'Escape') {
    if (!drawer.inert) closePanel()
    else if (hasNote) { dismissNote(); clearHighlights() }
    return
  }
  if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return
  if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return
  if ((e.code === 'Space' || e.key === ' ') && e.target instanceof Element && e.target.closest('button, a[href]')) return
  if (e.key.toLowerCase() === 'h' || e.code === 'Space' || e.key === ' ') {
    e.preventDefault()
    if (!e.repeat) {
      if (e.key.toLowerCase() === 'h') toggleHeatmap()
      else locateFrontier()
    }
  }
})
toast.addEventListener('click', () => { dismissNote(); clearHighlights() })
soundButton.addEventListener('click', () => {
  const enabled = sound.toggle()
  soundButton.setAttribute('aria-pressed', String(enabled))
  soundButton.title = enabled ? '关闭音效' : '开启音效'
  document.getElementById('sound-glyph')!.setAttribute('href', enabled ? '#i-volume' : '#i-mute')
})
const startNewGame = () => changeBoard(swSteps, randomSeed(seed))
get('restart').addEventListener('click', startNewGame)
get('replay-seed').addEventListener('click', startBoard)
heatButton.addEventListener('click', toggleHeatmap)
locateButton.addEventListener('click', locateFrontier)
get('shuffle').addEventListener('click', startNewGame)
function useTypedSeed() {
  const value = seedBox.value.trim(), parsed = Number(value)
  if (!/^\d{1,10}$/.test(value) || parsed > 0xffffffff) {
    seedBox.value = String(seed)
    get('seed-error').hidden = false
    return
  }
  changeBoard(swSteps, parsed)
}
seedBox.addEventListener('blur', e => {
  if (e.relatedTarget instanceof Element && e.relatedTarget.closest('#replay-seed, #shuffle, #restart')) return
  if (seedBox.value !== String(seed)) useTypedSeed()
})
seedBox.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.isComposing) return
  e.preventDefault()
  useTypedSeed()
  seedBox.blur()
})
for (const [button, flag] of [[revealButton, false], [flagButton, true]] as const) {
  button.addEventListener('click', () => {
    pauseDemo('已切换为手动操作。')
    dismissNote()
    clearHighlights()
    setMode(flag)
  })
}
function showHint() {
  pauseDemo('演示已暂停。')
  if (riskMap?.hasConflict) {
    dismissNote()
    clearHighlights()
    return
  }
  if (phaseNow() === 'ready') {
    note('先揭开一个环，或点「' + get('demo-label').textContent + '」从推荐首环开始。')
    return
  }
  const hint = endless ? endless.hint() : findHint(game.graph, visible, game.mineCount)
  if (hint) sound.play('hint')
  if (endless) scene?.showEndless(hint ? endless.marks(hint) : null, [], true)
  else scene?.show(visible, hint)
  note(hint?.reason ?? (endless?.riskMap().hasConflict ? '当前标旗存在逻辑冲突，请核对旗位。' : noHint), hint)
}
hintButton.addEventListener('click', showHint)
demoButton.addEventListener('click', toggleDemo)

interface Example {
  model: 'c60' | 'c240' | 'nanotube' | 'graphene'
  seed: number
  opening: number
  rules?: GameMode
  flags?: readonly number[]
  reveals?: readonly number[]
  heat?: boolean
  focus?: number
  sw?: number
}

// Ring numbers match the one-based labels players see on the board.
const examples = new Map<string, Example>([
  ['c60-l3', { model: 'c60', seed: 2495, opening: 28, flags: [4], reveals: [1, 15] }],
  ['c240-heatmap', { model: 'c240', seed: 8, opening: 18, flags: [56, 77], rules: 'classic', heat: true, focus: 113 }],
  ['cnt-unroll', { model: 'nanotube', seed: 17, opening: 44, heat: true }],
  ['graphene-sw3', { model: 'graphene', seed: 27, opening: 21, sw: 3, heat: true }],
])

function loadExample() {
  const id = new URLSearchParams(location.hash.slice(1)).get('demo')
  const example = id && examples.get(id)
  if (!example) return false
  if (!drawer.inert) closePanel()
  if (gallery.open) gallery.close()
  selected = example.model
  difficulty = 'standard'
  rules = example.rules ?? 'no-guess'
  if (selected === 'nanotube') vector = describeChiralVector(10, 4)
  useBaseMesh(selected === 'nanotube' ? topologyPresets.nanotube.create(vector.n, vector.m) : topologyPresets[selected].create())
  changeBoard(example.sw ?? 0, example.seed)
  if (heatEnabled !== Boolean(example.heat)) toggleHeatmap()

  usedDemo = true
  firstRing = example.opening - 1
  game.reveal(firstRing)
  for (const ring of example.flags ?? []) game.toggleFlag(ring - 1)
  for (const ring of example.reveals ?? []) game.reveal(ring - 1)
  syncBoard('reveal', [firstRing])
  if (id === 'c60-l3') showHint()
  if (id === 'cnt-unroll') setUnroll(100)
  if (example.focus) {
    scene?.locateRing(topology.faces[example.focus - 1])
    inspect(example.focus - 1)
  }
  return true
}

for (const link of document.querySelectorAll<HTMLAnchorElement>('#examples a')) {
  link.addEventListener('click', e => {
    if (!e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey && link.hash === location.hash) loadExample()
  })
}
window.addEventListener('hashchange', loadExample)

try {
  scene = new BoardScene(get<HTMLCanvasElement>('cage'), topology, visible, act, inspect,
    () => pauseDemo('画布操作已暂停演示。'))
} catch (error) {
  get('webgl-error').hidden = false
  console.error('BuckyMine could not initialize the 3D view.', error)
}
if (!loadExample()) startBoard()
if (import.meta.hot) import.meta.hot.dispose(() => {
  window.removeEventListener('hashchange', loadExample)
  window.clearTimeout(demoTimer)
  window.clearInterval(timer)
  scene?.dispose()
  sound.dispose()
})
