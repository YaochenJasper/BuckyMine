import { MathUtils, OrthographicCamera, Plane, Raycaster, Vector2, Vector3, type Scene, type Texture, type WebGLRenderer } from 'three'
import type { EndlessGraphene } from '../core/endlessGraphene'
import type { EndlessCnt } from '../core/endlessCnt'
import type { CellView } from '../core/game'
import { CarbonCage } from './cage'
import { flatKey, flatPosition, GrapheneField } from './grapheneField'
import type { WorldHint } from './endlessSession'

export type EndlessBoard = EndlessGraphene | EndlessCnt
export interface EndlessActions { act(key: string, flag: boolean): void; inspect(key: string | null): void }
interface Touch { x: number; y: number; startX: number; startY: number; key: string | null; dragged: boolean; flag: boolean }
interface Pose { x: number; y: number; angle: number; zoom: number }

const hidden: CellView = { state: 'hidden' }
const tau = Math.PI * 2
const tubePitch = 0.23
const clamp = MathUtils.clamp

export class EndlessScene {
  private readonly flat: GrapheneField | null
  private readonly tube: EndlessCnt | null
  private cage: CarbonCage | null = null
  private ids = new Map<string, number>()
  private previous = new Map<string, CellView>()
  private risks: ReadonlyMap<string, number> | null = null
  private hint: WorldHint | null = null
  private locator: string | null = null
  private hover: string | null = null
  private pointer: Vector2 | null = null
  private readonly touches = new Map<number, Touch>()
  private readonly ray = new Raycaster()
  private readonly ndc = new Vector2()
  private readonly eye = new Vector3()
  private readonly focus = new Vector3()
  private readonly cut = new Plane(new Vector3(0, -1, 0), 0)
  private growth: { from: number; to: number; start: number } | null = null
  private minY = 0
  private maxY = 0
  private topInset = 0
  private bottomInset = 0
  private unitsPerPixel = 1
  private readonly pose: Pose = { x: 0, y: 0, angle: 0, zoom: 1 }
  private destination: Pose = { ...this.pose }
  private lastFrame = 0
  private dirty = true
  private moving = false

  constructor(
    private readonly board: EndlessBoard,
    private readonly metallic: boolean,
    private readonly actions: EndlessActions,
    private readonly canvas: HTMLCanvasElement,
    private readonly world: Scene,
    private readonly camera: OrthographicCamera,
    private readonly renderer: WebGLRenderer,
    private readonly environment: Texture,
    private readonly invalidate: () => void,
    private readonly interaction: () => void,
  ) {
    this.flat = 'mesh' in board ? null : new GrapheneField(board)
    this.tube = 'mesh' in board ? board : null
    if (this.flat) this.world.add(this.flat.mesh)
    else if (this.tube) {
      this.rebuildTube(false)
      const opening = this.cage!.topology.faces[this.ids.get(board.opening)!]
      this.pose.angle = Math.atan2(opening.center.x, opening.center.z)
      this.pose.y = (this.minY + this.maxY) / 2
      this.renderer.clippingPlanes = [this.cut]
      this.destination = { ...this.pose }
    }
    this.camera.up.set(0, 1, 0)
    this.mark()
    this.resize()
  }

  private rebuildTube(growing: boolean) {
    const tube = this.tube!
    const oldTop = this.growth ? this.cut.constant : this.maxY
    this.cage?.dispose()
    this.cage = new CarbonCage(tube.mesh, this.environment, this.metallic)
    this.world.add(this.cage.group)
    this.ids = new Map(tube.keys.map((key, i) => [key, i]))
    this.minY = Math.min(...tube.mesh.atoms.map(p => p.y))
    this.maxY = Math.max(...tube.mesh.atoms.map(p => p.y))
    this.cut.constant = this.maxY + .025
    if (growing && oldTop < this.maxY - .01) {
      this.growth = { from: oldTop + .016, to: this.cut.constant, start: performance.now() }
      this.cut.constant = this.growth.from
    } else this.growth = null
    // Preserve visible rings' previous states across element reindexing, so the
    // same click still propagates a reveal wave through a newly extended mesh.
    this.cage.setCells(tube.keys.map(key => this.previous.get(key) ?? hidden), false)
    this.applyTubeRisks()
  }

  resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight
    if (!w || !h) return
    // The tube can extend well past the screen. Keep the two HUD regions
    // clear and center its active rows in the playable part of a phone.
    const portraitTube = !!this.tube && w <= 550 && h > w
    const bounds = this.canvas.getBoundingClientRect()
    this.topInset = portraitTube ? Math.min(.45 * h, document.querySelector('.hud')!.getBoundingClientRect().bottom - bounds.top + 8) : 0
    this.bottomInset = portraitTube ? bounds.bottom - document.querySelector('.dock')!.getBoundingClientRect().top + 8 : 0
    this.canvas.style.setProperty('--tube-pad-top', this.topInset + 'px')
    this.canvas.style.setProperty('--tube-pad-bottom', this.bottomInset + 'px')
    const visibleH = h - this.topInset - this.bottomInset
    const units = this.flat ? 1 / clamp(Math.min(w, h) * .046, 24, 39)
      : 2.40 / Math.min(visibleH * (portraitTube ? .90 : .73), w * 1.27)
    this.unitsPerPixel = units
    this.camera.left = -w * units / 2
    this.camera.right = -this.camera.left
    this.applyCamera()
    this.changed()
  }

  private applyCamera() {
    const { x, y, angle, zoom } = this.pose
    const tube = this.tube !== null
    this.camera.position.set(x + (tube ? 5 * Math.sin(angle) : 0), y + (tube ? 5 * tubePitch : 0), tube ? 5 * Math.cos(angle) : 5)
    this.camera.lookAt(x, y, 0)
    this.camera.zoom = zoom
    const half = this.canvas.clientHeight * this.unitsPerPixel / 2
    const shift = (this.topInset - this.bottomInset) * this.unitsPerPixel / (2 * zoom)
    this.camera.top = half + shift
    this.camera.bottom = -half + shift
    this.camera.updateProjectionMatrix()
    this.camera.updateMatrixWorld()
    this.canvas.dataset.zoom = zoom.toFixed(3)
    if (tube) this.canvas.dataset.cameraHeight = y.toFixed(4)
  }

  private changed() { this.dirty = true; this.invalidate() }

  show(hint: WorldHint | null, origins: readonly string[], follow: boolean, instant: boolean) {
    const oldHint = this.hint
    this.hint = hint
    if (origins.length || hint) this.locator = null
    if (this.flat) this.flat.changed()
    if (this.tube) {
      if (this.tube.mesh !== this.cage!.topology) this.rebuildTube(!instant)
      const cells = this.tube.keys.map(key => this.board.view(key))
      this.cage!.setCells(cells, !instant, this.indices(origins))
      this.previous = new Map(this.tube.keys.map((key, i) => [key, cells[i]]))
    }
    this.mark()
    if (hint && (hint !== oldHint || follow)) this.frameKeys(hint.targets, false)
    else if (follow && origins.length) this.frameKeys(origins, false)
    this.changed()
  }

  private indices(keys: readonly string[]) {
    return keys.flatMap(key => { const i = this.ids.get(key); return i === undefined ? [] : [i] })
  }

  risksChanged(risks: ReadonlyMap<string, number> | null) {
    this.risks = risks
    if (this.flat) this.flat.setRisks(risks)
    else this.applyTubeRisks()
    this.changed()
  }

  private applyTubeRisks() {
    const risks = new Map<number, number>()
    if (this.risks) for (const [key, risk] of this.risks) {
      const id = this.ids.get(key)
      if (id !== undefined) risks.set(id, risk)
    }
    this.cage!.setRiskMap(this.risks ? risks : null)
  }

  private mark() {
    if (this.flat) { this.flat.mark(this.hover, this.hint, this.locator); return }
    const picked = this.hover === null ? null : this.ids.get(this.hover) ?? null
    const source = this.hint
    const locate = this.locator ?? (this.board.status === 'ready' ? this.board.opening : null)
    const hint = source ? { targets: this.indices(source.targets), sourceCells: this.indices(source.sourceCells), action: source.action }
      : locate ? { targets: [], sourceCells: this.indices([locate]), action: 'reveal' as const } : null
    this.cage!.accents(picked, hint)
  }

  locate(keys: readonly string[]) {
    const key = this.frameKeys(keys, true)
    this.locator = key
    this.mark()
    this.changed()
    return key
  }

  private frameKeys(keys: readonly string[], center: boolean) {
    let selected: string | null = null, best = Infinity
    const pos = new Vector3()
    for (const key of keys) {
      let score: number
      if (this.flat) {
        const xy = flatPosition(key)
        score = (xy.x - this.pose.x) ** 2 + (xy.y - this.pose.y) ** 2
      } else {
        const id = this.ids.get(key)
        if (id === undefined) continue
        const f = this.cage!.topology.faces[id]
        // Elevation has priority. Equal-height candidates prefer the current wall.
        score = -f.center.y * 10000 - f.normal.x * Math.sin(this.pose.angle) - f.normal.z * Math.cos(this.pose.angle)
      }
      if (score < best) { best = score; selected = key }
    }
    if (selected === null) return null
    if (this.flat) {
      const xy = flatPosition(selected)
      pos.set(xy.x, xy.y, 0).project(this.camera)
      if (center || Math.abs(pos.x) > .68 || Math.abs(pos.y) > .50) {
        this.destination.x = xy.x
        this.destination.y = xy.y
      }
    } else {
      const face = this.cage!.topology.faces[this.ids.get(selected)!]
      const next = Math.atan2(face.center.x, face.center.z)
      const turn = Math.atan2(Math.sin(next - this.pose.angle), Math.cos(next - this.pose.angle))
      pos.copy(face.center).project(this.camera)
      if (center || Math.abs(turn) > .85 || Math.abs(pos.y) > .38) {
        this.destination.angle = this.pose.angle + turn
        // The optical axis slopes up from the cylinder axis toward the viewer.
        // Compensate for wall radius so the picked face lands at viewport center.
        this.destination.y = face.center.y - tubePitch * Math.hypot(face.center.x, face.center.z)
      }
    }
    this.changed()
    return selected
  }

  loss(key: string, instant: boolean) {
    this.locator = null
    if (!instant && this.cage) {
      const id = this.ids.get(key)
      if (id !== undefined) this.cage.playOutcome('lost', id)
    }
    this.mark()
    this.changed()
  }

  private pick(x: number, y: number) {
    const bounds = this.canvas.getBoundingClientRect()
    if (y < bounds.top + this.topInset || y > bounds.bottom - this.bottomInset) return null
    this.ndc.set(2 * (x - bounds.left) / bounds.width - 1, 1 - 2 * (y - bounds.top) / bounds.height)
    if (this.flat) {
      return flatKey(this.pose.x + this.ndc.x * this.camera.right / this.pose.zoom,
        this.pose.y + this.ndc.y * this.camera.top / this.pose.zoom)
    }
    this.ray.setFromCamera(this.ndc, this.camera)
    const hit = this.ray.intersectObjects(this.cage!.pickables, false).find(hit => hit.point.y <= this.cut.constant)
    const id: number | undefined = hit?.object.userData.ringId
    return id !== undefined && this.ray.ray.direction.dot(this.cage!.topology.faces[id].normal) < 0
      ? this.tube!.keys[id] : null
  }

  private setHover(key: string | null) {
    if (key === this.hover) return
    this.hover = key
    this.canvas.classList.toggle('on-ring', key !== null)
    this.mark()
    this.actions.inspect(key)
    this.changed()
  }

  leave() { this.pointer = null; this.setHover(null) }

  down(e: PointerEvent) {
    this.interaction()
    this.destination = { ...this.pose }
    if (this.locator) { this.locator = null; this.mark(); this.changed() }
    const multi = this.touches.size > 0
    for (const touch of this.touches.values()) touch.dragged = true
    this.touches.set(e.pointerId, {
      x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY,
      key: this.pick(e.clientX, e.clientY), dragged: multi || (e.button !== 0 && e.button !== 2), flag: e.button === 2 || e.shiftKey || e.ctrlKey
    })
    this.canvas.setPointerCapture(e.pointerId)
  }

  private pan(dx: number, dy: number) {
    const units = 2 * this.camera.top / (this.canvas.clientHeight * this.destination.zoom)
    if (this.flat) this.destination.x -= dx * units
    else this.destination.angle -= dx * tau / Math.max(320, this.canvas.clientWidth * .85)
    this.destination.y += dy * units * (this.tube ? 1.03 : 1)
    if (this.tube) this.destination.y = clamp(this.destination.y, this.minY, this.maxY)
  }

  private zoom(factor: number, x: number, y: number) {
    const z = this.destination.zoom
    this.destination.zoom = clamp(z * factor, .22, 1.8)
    if (this.flat) {
      const b = this.canvas.getBoundingClientRect()
      const delta = 1 / z - 1 / this.destination.zoom
      this.destination.x += (2 * (x - b.left) / b.width - 1) * this.camera.right * delta
      this.destination.y += (1 - 2 * (y - b.top) / b.height) * this.camera.top * delta
    }
  }

  move(e: PointerEvent) {
    const touch = this.touches.get(e.pointerId)
    if (!touch) {
      if (e.pointerType !== 'touch') { this.pointer = new Vector2(e.clientX, e.clientY); this.invalidate() }
      return
    }
    const dx = e.clientX - touch.x, dy = e.clientY - touch.y
    if (Math.hypot(e.clientX - touch.startX, e.clientY - touch.startY) >= 5) touch.dragged = true
    if (touch.dragged) {
      this.canvas.classList.add('dragging')
      this.leave()
      if (this.touches.size === 2) {
        const other = [...this.touches.values()].find(t => t !== touch)!
        const old = Math.hypot(other.x - touch.x, other.y - touch.y)
        const distance = Math.hypot(other.x - e.clientX, other.y - e.clientY)
        if (old > 1 && distance > 1) this.zoom(distance / old, (other.x + e.clientX) / 2, (other.y + e.clientY) / 2)
        this.pan(dx / 2, dy / 2)
      } else if (this.touches.size === 1) this.pan(dx, dy)
      this.changed()
    }
    touch.x = e.clientX
    touch.y = e.clientY
  }

  up(e: PointerEvent) {
    const touch = this.touches.get(e.pointerId)
    this.cancel(e)
    if (!touch || touch.dragged || Math.hypot(e.clientX - touch.startX, e.clientY - touch.startY) >= 5) return
    const key = this.pick(e.clientX, e.clientY)
    if (key !== null && key === touch.key) this.actions.act(key, touch.flag || e.shiftKey)
  }

  cancel(e: PointerEvent) {
    this.touches.delete(e.pointerId)
    if (!this.touches.size) this.canvas.classList.remove('dragging')
    if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId)
  }

  wheel(e: WheelEvent) {
    e.preventDefault()
    this.interaction()
    const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.canvas.clientHeight : 1)
    if (this.flat || e.ctrlKey) this.zoom(Math.exp(-clamp(delta, -600, 600) * .002), e.clientX, e.clientY)
    else this.climb(-delta * .0026)
    this.changed()
  }

  climb(delta: number) {
    if (!this.tube) return
    this.destination.y = clamp(this.destination.y + delta, this.minY, this.maxY)
    this.changed()
  }

  get isTube() { return this.tube !== null }
  get animating() { return this.moving || !!this.growth || !!this.cage?.animating }

  turnIdle(angle: number) {
    this.pose.angle += angle
    this.destination.angle += angle
    this.dirty = true
  }

  draw(time: number, instant: boolean) {
    const dt = this.lastFrame ? clamp(time - this.lastFrame, 1, 40) : 16
    this.lastFrame = time
    const k = instant ? 1 : 1 - Math.exp(-dt / 72)
    this.moving = false
    for (const prop of ['x', 'y', 'angle', 'zoom'] as const) {
      const delta = this.destination[prop] - this.pose[prop]
      if (!delta) continue
      this.dirty = true
      if (instant || Math.abs(delta) < (this.flat && (prop === 'x' || prop === 'y') ? .001 : .00015)) this.pose[prop] = this.destination[prop]
      else { this.pose[prop] += k * delta; this.moving = true }
    }
    if (this.growth) {
      const t = instant ? 1 : clamp((time - this.growth.start) / 420, 0, 1)
      this.cut.constant = MathUtils.lerp(this.growth.from, this.growth.to, t * t * (3 - 2 * t))
      if (t >= 1) this.growth = null
      this.dirty = true
    }
    if (this.cage?.advanceReveals(time, instant)) this.dirty = true
    if (this.cage?.advanceEffects(time, instant)) this.dirty = true
    if (this.dirty) this.applyCamera()
    if (this.pointer && !this.touches.size) this.setHover(this.pick(this.pointer.x, this.pointer.y))
    if (!this.dirty) return false
    const { x, y, zoom } = this.pose
    if (this.flat) {
      const hw = this.camera.right / zoom, hh = this.camera.top / zoom
      const count = this.flat.sync(x - hw, x + hw, y - hh, y + hh)
      this.canvas.dataset.visibleRings = String(count)
    } else {
      const ppu = this.canvas.clientHeight * zoom / (this.camera.top - this.camera.bottom)
      this.cage!.alignView(this.eye.subVectors(this.camera.position, this.focus.set(0, y, 0)).normalize(), ppu)
      this.canvas.dataset.visibleRings = String(this.ids.size)
    }
    this.dirty = false
    return true
  }

  dispose() {
    this.canvas.style.removeProperty('--tube-pad-top')
    this.canvas.style.removeProperty('--tube-pad-bottom')
    for (const id of this.touches.keys()) if (this.canvas.hasPointerCapture(id)) this.canvas.releasePointerCapture(id)
    this.touches.clear()
    this.flat?.dispose()
    this.cage?.dispose()
    this.renderer.clippingPlanes = []
    this.canvas.classList.remove('dragging', 'on-ring')
    delete this.canvas.dataset.visibleRings
    delete this.canvas.dataset.zoom
    delete this.canvas.dataset.cameraHeight
  }
}
