import {
  Color, DirectionalLight, HemisphereLight, Mesh, MeshBasicMaterial, NoToneMapping,
  OrthographicCamera, PlaneGeometry, PMREMGenerator, Quaternion, Raycaster, Scene, Spherical, Vector2,
  Vector3, WebGLRenderer, type WebGLRenderTarget,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { Ring, TopologyMesh } from '../core/fullerene'
import type { CellView } from '../core/game'
import type { Hint } from '../core/solver'
import { CarbonCage, isFrontier } from './cage'
import { EndlessScene, type EndlessBoard, type EndlessActions } from './endlessScene'
import type { WorldHint } from './endlessSession'

interface Press {
  x: number; y: number; id: number | null; flag: boolean; dragged: boolean
}
interface Flight {
  start: number; duration: number; from: Spherical; toPhi: number; turn: number; fromZoom: number; toZoom: number
  fromFocus: Vector3; toFocus: Vector3; fromUp: Vector3; toUp: Vector3; locate?: number
}
const homeDirections = {
  sphere: new Vector3(1.30, 0.68, 2.55).normalize(),
  plane: new Vector3(0.30, 0.53, 2.65).normalize(),
  cylinder: new Vector3(0.95, 1.15, 2.55).normalize(),
  mobius: new Vector3(-.90, 1.90, 2.45).normalize(),
  torus: new Vector3(1.20, 1.80, 2.25).normalize(),
  saddle: new Vector3(.82, -1.32, 2.65).normalize(),
  cone: new Vector3(1.30, 1.65, 2.30).normalize(),
}
const front = new Vector3(0, 0, 1), vertical = new Vector3(0, 1, 0)
const cameraUp = new Vector3(-0.36, 0.93, 0.05).normalize()
const toOrbitAxes = new Quaternion().setFromUnitVectors(cameraUp, new Vector3(0, 1, 0))
const toWorldAxes = toOrbitAxes.clone().invert()

function frameExtent(corners: Vector3[], camera: OrthographicCamera) {
  return Math.max(...corners.map(corner => {
    const p = corner.clone().project(camera)
    return Math.max(Math.abs(p.x), Math.abs(p.y))
  }))
}

function captureStudio(renderer: WebGLRenderer) {
  const studio = new Scene()
  studio.background = new Color(0x74777d)
  const plane = new PlaneGeometry()
  const strips = [
    { xyz: [-3.2, 4.0, 3.1], width: 7.0, height: 3.5, tilt: -0.28, color: 0xf4f2ee, power: 2.2 },
    { xyz: [4.1, 0.7, 1.8], width: 1.7, height: 5.6, tilt: 0.15, color: 0xd9e2ed, power: 1.5 },
    { xyz: [1.0, 2.7, -3.2], width: 4.8, height: 1.6, tilt: -0.5, color: 0xe7ebef, power: 1.8 },
  ].map(({ xyz, width, height, tilt, color, power }) => {
    const material = new MeshBasicMaterial({ color: new Color(color).multiplyScalar(power), toneMapped: false })
    const light = new Mesh(plane, material)
    light.position.fromArray(xyz)
    light.scale.set(width, height, 1)
    light.lookAt(0, 0, 0)
    light.rotateZ(tilt)
    studio.add(light)
    return material
  })
  const generator = new PMREMGenerator(renderer)
  try {
    return generator.fromScene(studio, 0.10, 0.1, 20, { size: 128 })
  } finally {
    generator.dispose()
    plane.dispose()
    strips.forEach(material => material.dispose())
  }
}

export class BoardScene {
  private readonly world = new Scene()
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 20)
  private readonly raycaster = new Raycaster()
  private readonly ndc = new Vector2()
  private readonly direction = new Vector3()
  private readonly orbit = new Spherical()
  private readonly renderer: WebGLRenderer
  private readonly environment: WebGLRenderTarget
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  private readonly controls: OrbitControls
  private readonly observer: ResizeObserver
  private readonly listeners = new AbortController()
  private readonly presses = new Map<number, Press>()
  private endless: EndlessScene | null = null
  private renderedFrames = 0
  private cage: CarbonCage
  private hover: number | null = null
  private point: { x: number; y: number } | null = null
  private hint: Hint | null = null
  private flight: Flight | null = null
  private frame = 0
  private drawing = false
  private dirty = true
  private ready = true
  private touched = false
  private spinTime = 0
  private rolledView: { direction: Vector3; focus: Vector3; zoom: number } | null = null

  constructor(
    private readonly canvas: HTMLCanvasElement,
    topology: TopologyMesh,
    cells: readonly CellView[],
    private readonly act: (id: number, flag: boolean) => void,
    private readonly inspect: (id: number | null) => void,
    private readonly onInteraction: () => void,
  ) {
    this.renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.setClearColor(0x07080b, 0)
    // Keep the low sRGB graphite values distinct from the canvas in shadow.
    this.renderer.toneMapping = NoToneMapping
    this.environment = captureStudio(this.renderer)
    this.world.environment = this.environment.texture
    this.world.environmentIntensity = 0.88
    this.camera.position.copy(homeDirections[topology.meta.surface]).multiplyScalar(5)
    this.camera.up.copy(cameraUp)
    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.enableDamping = !this.instantMotion
    this.controls.dampingFactor = 0.13
    this.controls.enablePan = false
    this.controls.rotateSpeed = 0.68
    this.controls.zoomSpeed = 0.75
    this.controls.minZoom = 0.72
    this.controls.maxZoom = 2.35
    this.controls.update()
    this.controls.saveState()
    this.world.add(new HemisphereLight(0xe0e4ec, 0x90949b, 1.45))
    const key = new DirectionalLight(0xf5f1eb, 1.55)
    key.position.set(-3, 4, 5)
    const rim = new DirectionalLight(0xc9d1dd, 0.65)
    rim.position.set(3, 1.5, -4)
    this.world.add(key, rim)
    this.cage = new CarbonCage(topology, this.environment.texture)
    this.world.add(this.cage.group)
    this.cage.setCells(cells, false)
    this.observer = new ResizeObserver(this.resize)
    this.observer.observe(canvas)
    this.controls.addEventListener('change', this.invalidate)
    const opts = { signal: this.listeners.signal }
    this.reducedMotion.addEventListener('change', () => {
      this.spinTime = 0
      this.controls.enableDamping = !this.instantMotion
      this.invalidate()
    }, opts)
    document.addEventListener('visibilitychange', () => { this.spinTime = 0; this.schedule() }, opts)
    canvas.addEventListener('pointerdown', this.pointerDown, opts)
    canvas.addEventListener('pointermove', this.pointerMove, opts)
    canvas.addEventListener('pointerup', this.pointerUp, opts)
    canvas.addEventListener('pointercancel', this.cancelPress, opts)
    canvas.addEventListener('lostpointercapture', this.cancelPress, opts)
    canvas.addEventListener('pointerleave', () => {
      if (this.endless) this.endless.leave()
      else { this.point = null; this.setHover(null) }
    }, opts)
    canvas.addEventListener('wheel', e => {
      this.touched = true
      if (this.endless) this.endless.wheel(e)
      else this.interruptFlight()
    }, { ...opts, passive: false })
    document.addEventListener('keydown', e => {
      if (!this.endless?.isTube || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable="true"]')) return
      const key = e.key.toLowerCase()
      if (key === 'w' || key === 's') {
        e.preventDefault()
        this.onInteraction()
        this.endless.climb(key === 'w' ? .23 : -.23)
      }
    }, opts)
    canvas.addEventListener('contextmenu', e => e.preventDefault(), opts)
    this.resize()
  }

  private get instantMotion() { return this.reducedMotion.matches }

  setReady(ready: boolean) {
    if (this.ready === ready) return
    this.ready = ready
    this.spinTime = 0
    if (ready) this.schedule()
  }

  private get canSpin() {
    return this.ready && !this.touched && !this.instantMotion && !document.hidden && !this.flight && !this.hint &&
      (this.endless ? this.endless.isTube : !this.cage.fraction && this.cage.topology.meta.surface !== 'plane')
  }

  private resetMotion() {
    this.touched = false
    this.spinTime = 0
    this.rolledView = null
    this.canvas.dataset.unroll = '0'
  }

  setUnroll(value: number) {
    if (this.endless || !this.cage.topology.unroll || !Number.isFinite(value)) return
    const t = Math.max(0, Math.min(1, value))
    if (t === this.cage.fraction) return
    this.touched = true
    this.rolledView ??= {
      direction: this.camera.position.clone().sub(this.controls.target).normalize(),
      focus: this.controls.target.clone(), zoom: this.camera.zoom,
    }
    const rolled = this.rolledView
    this.cage.setUnroll(t)
    this.canvas.dataset.unroll = String(t)
    this.controls.enableRotate = t < 1
    this.controls.enablePan = t === 1
    this.resize()
    const rotation = new Quaternion().setFromUnitVectors(rolled.direction, front)
    const direction = rolled.direction.clone().applyQuaternion(new Quaternion().slerp(rotation, t))
    this.flyTo(direction, rolled.focus.clone().multiplyScalar(1 - t), t === 0 || t === 1 ? 280 : 95,
      undefined, undefined, rolled.zoom * (1 - t) + t, cameraUp.clone().lerp(vertical, t).normalize())
    if (t === 0) this.rolledView = null
  }

  setEndless(board: EndlessBoard, metallicTube: boolean, callbacks: EndlessActions) {
    this.resetMotion()
    this.endless?.dispose()
    this.cage.group.visible = false
    this.controls.enabled = false
    this.presses.clear()
    this.flight = null
    this.hint = null
    this.hover = null
    this.point = null
    this.canvas.classList.remove('dragging','on-ring')
    this.endless = new EndlessScene(board, metallicTube, callbacks, this.canvas, this.world, this.camera,
      this.renderer, this.environment.texture, this.invalidate, () => { this.touched = true; this.onInteraction() })
    this.resize()
    callbacks.inspect(null)
  }

  showEndless(hint: WorldHint | null, origins: readonly string[] = [], follow = false) {
    this.endless?.show(hint, origins, follow, this.instantMotion)
  }

  setEndlessRisks(map: ReadonlyMap<string, number> | null) { this.endless?.risksChanged(map) }
  locateEndless(keys: readonly string[]) { return this.endless?.locate(keys) ?? null }
  playEndlessLoss(key: string) { this.endless?.loss(key, this.instantMotion) }

  setBoard(topology: TopologyMesh, cells: readonly CellView[], metallicTube = false) {
    this.resetMotion()
    if (this.endless) {
      this.endless.dispose()
      this.endless = null
      this.cage.group.visible = true
      this.controls.enabled = true
    }
    this.camera.up.copy(cameraUp)
    this.controls.enablePan = false
    this.controls.enableRotate = true
    const metallic = topology.meta.id === 'nanotube' && metallicTube
    if (topology !== this.cage.topology || metallic !== this.cage.metallicTube) {
      this.cage.dispose()
      this.cage = new CarbonCage(topology, this.environment.texture, metallic)
      this.world.add(this.cage.group)
    }
    this.cage.setUnroll(0)
    this.cage.clearEffects()
    this.cage.setRiskMap(null)
    this.flight = null
    this.hint = null
    this.point = null
    this.hover = null
    this.inspect(null)
    this.presses.clear()
    this.canvas.classList.remove('dragging', 'on-ring')
    this.controls.enableDamping = false
    this.controls.update()
    this.controls.position0.copy(homeDirections[topology.meta.surface]).multiplyScalar(5)
    this.controls.reset()
    this.controls.enableDamping = !this.instantMotion
    this.cage.setCells(cells, false)
    this.cage.accents(null, null)
    this.resize()
  }

  show(cells: readonly CellView[], hint: Hint | null, flightDuration = 420, origins: readonly number[] = []) {
    if (this.endless) return
    const changedHint = this.hint !== hint
    this.hint = hint
    this.cage.setCells(cells, !this.instantMotion, origins)
    this.cage.accents(this.hover, hint)
    if (this.flight?.locate !== undefined && cells[this.flight.locate]?.state !== 'hidden') this.flight = null
    if (changedHint) {
      this.flight = null
      if (hint) this.frameHint(hint, flightDuration)
    }
    this.invalidate()
  }

  overview() {
    if (this.endless) return
    const t = this.cage.fraction, dir = homeDirections[this.cage.topology.meta.surface].clone().lerp(front, t).normalize()
    this.flyTo(dir, new Vector3(), 450)
  }

  setRiskMap(map: ReadonlyMap<number, number> | null) {
    this.cage.setRiskMap(map)
    this.invalidate()
  }

  playOutcome(outcome: 'won' | 'lost', origin: number) {
    if (this.flight?.locate !== undefined) this.flight = null
    if (this.instantMotion) this.cage.clearEffects()
    else this.cage.playOutcome(outcome, origin)
    this.invalidate()
  }

  locateFrontier(cells: readonly CellView[]): number | null {
    this.cage.cancelLocator()
    this.flight = null
    this.invalidate()
    const hidden = this.cage.faces.filter(face => cells[face.id]?.state === 'hidden')
    if (!hidden.length) return null
    const frontier = hidden.filter(face => isFrontier(face, cells))
    const candidates = frontier.length ? frontier : hidden
    this.camera.updateMatrixWorld()
    const eye = this.camera.position.clone().sub(this.controls.target).normalize()
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight
    const ranked = candidates.map(face => {
      const point = new Vector3().copy(face.center).project(this.camera)
      return { face, distance: (w * point.x) ** 2 + (h * point.y) ** 2 }
    }).sort((a, b) => a.distance - b.distance)
    // An obscured frontier still takes precedence over visible ocean cells.
    const visible = ranked.find(({ face }) => this.exposed(face, eye))
    const anchor = visible?.face ?? candidates.reduce((nearest, face) =>
      this.camera.position.distanceToSquared(face.center) < this.camera.position.distanceToSquared(nearest.center) ? face : nearest)
    this.locateRing(anchor, eye)
    return anchor.id
  }

  locateRing(anchor: Ring, eye = this.camera.position.clone().sub(this.controls.target).normalize()) {
    const direction = this.locateDirection(anchor, eye)
    this.flyTo(direction, new Vector3().copy(anchor.center), 440, anchor.vertices.map(v => new Vector3().copy(v)), anchor.id)
  }

  private exposed(face: Ring, direction: Vector3) {
    this.raycaster.ray.origin.copy(face.center).addScaledVector(direction, 5)
    this.raycaster.ray.direction.copy(direction).negate()
    return this.hitRing() === face.id
  }

  private locateDirection(face: Ring, eye: Vector3) {
    const normal = new Vector3().copy(face.normal)
    const both = this.cage.doubleSided
    if (both && normal.dot(eye) < 0) normal.negate()
    if (this.exposed(face, normal)) return normal
    // A fold of the Möbius strip may cover its own normal. Search both local hemispheres.
    const tangent = new Vector3().copy(face.vertices[0]).sub(face.center).projectOnPlane(normal).normalize()
    const bitangent = new Vector3().crossVectors(normal, tangent)
    for (const side of both ? [1, -1] : [1]) {
      const axis = normal.clone().multiplyScalar(side)
      if (side === -1 && this.exposed(face, axis)) return axis
      for (const cosine of [0.82, 0.48, 0.15]) {
        const sine = Math.sqrt(1 - cosine * cosine)
        const directions = Array.from({ length: 8 }, (_, i) => axis.clone().multiplyScalar(cosine)
          .addScaledVector(tangent, sine * Math.cos(i * Math.PI / 4))
          .addScaledVector(bitangent, sine * Math.sin(i * Math.PI / 4)))
        directions.sort((a, b) => eye.dot(b) - eye.dot(a))
        const clear = directions.find(direction => this.exposed(face, direction))
        if (clear) return clear
      }
    }
    return this.exposed(face, eye) ? eye : normal
  }

  private frameHint(hint: Hint, duration: number) {
    if (!hint.targets.length) return
    const rings = this.cage.faces, { meta } = this.cage.topology
    const folded = this.cage.fraction < 1 && (meta.surface === 'mobius' || meta.surface === 'torus')
    const offset = this.camera.position.clone().sub(this.controls.target), eye = offset.clone().normalize()
    const facing = (face: Ring) => new Vector3().copy(face.normal)
      .multiplyScalar(this.cage.doubleSided && eye.dot(face.normal) < 0 ? -1 : 1)
    const targets = hint.targets.map(id => rings[id]).sort((a, b) => eye.dot(facing(b)) - eye.dot(facing(a)))
    const anchor = targets.find(face => this.exposed(face, eye)) ?? targets[0]
    const axis = facing(anchor), location = new Vector3().copy(anchor.center)
    // A global deduction may cover opposite walls. Frame a target and the evidence in its neighborhood.
    const local = (face: Ring) => axis.dot(facing(face)) > 0.16 &&
      (meta.surface === 'sphere' || location.distanceToSquared(face.center) < 1.1 ** 2)
    const faces = [...new Set([...hint.targets, ...hint.sourceCells])].map(id => rings[id]).filter(local)
    const corners = faces.flatMap(face => face.vertices.map(v => new Vector3().copy(v)))
    if (faces.every(face => eye.dot(facing(face)) > 0.58 && (!folded || this.exposed(face, eye)))
      && frameExtent(corners, this.camera) < 0.9) return
    const target = faces.reduce((v, face) => v.add(facing(face)), axis.clone()).normalize()
    if (folded && !this.exposed(anchor, target)) {
      // A second fold can obscure a locally front-facing ring. Check the view through each side.
      const clear = [axis, target.clone().negate(), axis.clone().negate(), eye].find(dir => this.exposed(anchor, dir))
      target.copy(clear ?? this.locateDirection(anchor, eye))
    }
    const toFocus = new Vector3()
    if (meta.surface !== 'sphere') {
      const localTargets = targets.filter(local)
      for (const face of localTargets) toFocus.add(face.center)
      // Keep the surrounding sheet in view while moving the deduction toward the optical axis.
      toFocus.multiplyScalar(0.4 / localTargets.length)
    }
    this.flyTo(target, toFocus, duration, corners)
  }

  private flyTo(direction: Vector3, toFocus: Vector3, duration: number, corners?: Vector3[], locate?: number,
    zoom?: number, up = this.camera.up) {
    this.cage.cancelLocator()
    const fromFocus = this.controls.target.clone(), fromPosition = this.camera.position.clone(), fromZoom = this.camera.zoom
    if (this.controls.enableDamping) {
      // Consume any residual drag at flight start so it cannot turn the ring away after arrival.
      this.controls.enableDamping = false
      this.controls.update()
      this.controls.enableDamping = true
      this.controls.target.copy(fromFocus)
      this.camera.position.copy(fromPosition)
      this.camera.zoom = fromZoom
      this.camera.lookAt(fromFocus)
      this.camera.updateProjectionMatrix()
    }
    const from = new Spherical().setFromVector3(fromPosition.sub(fromFocus).applyQuaternion(toOrbitAxes))
    const targetDirection = this.cage.fraction === 1 ? front : direction
    const to = new Spherical().setFromVector3(targetDirection.clone().applyQuaternion(toOrbitAxes))
    // OrbitControls fixes camera up to the vertical. Stay on the same meridian at a pole.
    if (Math.sin(to.phi) < 0.055) to.theta = from.theta
    to.phi = Math.max(0.055, Math.min(Math.PI - 0.055, to.phi))
    to.radius = from.radius
    const turn = Math.atan2(Math.sin(to.theta - from.theta), Math.cos(to.theta - from.theta))
    const end = this.camera.clone()
    end.up.copy(up)
    end.position.setFromSpherical(to).applyQuaternion(toWorldAxes).add(toFocus)
    end.lookAt(toFocus)
    if (locate !== undefined) {
      // The portrait overview uses an off-center orthographic frustum. Put this ring at the actual viewport center.
      const offset = new Vector3((end.left + end.right) / 2, (end.top + end.bottom) / 2, 0).applyQuaternion(end.quaternion)
      toFocus.sub(offset)
      end.position.sub(offset)
    }
    end.updateMatrixWorld()
    this.flight = {
      start: performance.now(), duration, locate,
      from, toPhi: to.phi, turn, fromFocus, toFocus, fromUp: this.camera.up.clone(), toUp: up.clone(),
      fromZoom, toZoom: zoom ?? (corners ? Math.max(this.controls.minZoom, fromZoom * Math.min(1, 0.9 / frameExtent(corners, end))) : 1),
    }
    this.invalidate()
  }

  private resize = () => {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight
    if (!w || !h) return
    const dpr = this.renderer.getPixelRatio()
    if (this.canvas.width !== Math.floor(w * dpr) || this.canvas.height !== Math.floor(h * dpr)) {
      this.renderer.setSize(w, h, false)
    }
    if (this.endless) { this.endless.resize(); return }
    const portrait = w < h
    const diameter = Math.min(w * (portrait ? 0.88 : 0.84), h * (h < 490 ? 0.68 : 0.73))
    let unitsPerPixel = 2 * this.cage.radius / diameter
    let shiftPixels = portrait ? Math.min(40, h * 0.046) : 0
    const flat = this.cage.flatBounds, t = this.cage.fraction
    if (flat && t) {
      const box = this.canvas.getBoundingClientRect()
      const hud = document.querySelector('.hud')?.getBoundingClientRect()
      const slider = document.querySelector('#unroll-control')?.getBoundingClientRect()
      const top = portrait && hud ? Math.max(0, hud.bottom - box.top) + 10 : .10 * h
      const bottom = slider?.height ? box.bottom - slider.top + 10 : .15 * h
      const space = Math.max(h * .22, h - top - bottom)
      const fitted = Math.max(flat.width / (w * (portrait ? .89 : .71)), flat.height / (space * .90))
      unitsPerPixel = unitsPerPixel * (1 - t) + fitted * t
      shiftPixels = shiftPixels * (1 - t) + (top - bottom) / 2 * t
    }
    const y = shiftPixels * unitsPerPixel
    this.camera.top = h * unitsPerPixel / 2 + y
    this.camera.bottom = -h * unitsPerPixel / 2 + y
    this.camera.right = w * unitsPerPixel / 2
    this.camera.left = -this.camera.right
    this.camera.updateProjectionMatrix()
    this.invalidate()
  }

  private pick(x: number, y: number): number | null {
    const bounds = this.canvas.getBoundingClientRect()
    this.ndc.set((x - bounds.left) / bounds.width * 2 - 1, 1 - (y - bounds.top) / bounds.height * 2)
    this.camera.updateMatrixWorld()
    this.raycaster.setFromCamera(this.ndc, this.camera)
    return this.hitRing()
  }

  private hitRing() {
    const hit = this.raycaster.intersectObjects(this.cage.pickables, false)[0]
    const id: number | undefined = hit?.object.userData.ringId
    if (id === undefined) return null
    // Outside the core silhouette a ray can still meet the bevel of a far-side ring.
    return this.cage.doubleSided || this.raycaster.ray.direction.dot(this.cage.faces[id].normal) < 0 ? id : null
  }

  private setHover(id: number | null) {
    if (id === this.hover) return
    this.hover = id
    this.canvas.classList.toggle('on-ring', id !== null)
    this.cage.accents(id, this.hint)
    this.inspect(id)
    this.invalidate()
  }

  private interruptFlight = () => {
    this.flight = null
    this.cage.cancelLocator()
    this.invalidate()
    this.onInteraction()
  }

  private pointerDown = (event: PointerEvent) => {
    this.touched = true
    if (this.endless) { this.endless.down(event); return }
    this.interruptFlight()
    const multi = this.presses.size > 0
    if (multi) for (const press of this.presses.values()) press.dragged = true
    this.presses.set(event.pointerId, {
      x: event.clientX, y: event.clientY, id: this.pick(event.clientX, event.clientY),
      flag: event.button === 2 || event.shiftKey || event.ctrlKey,
      dragged: multi || (event.button !== 0 && event.button !== 2),
    })
  }

  private pointerMove = (event: PointerEvent) => {
    if (this.endless) { this.endless.move(event); return }
    const press = this.presses.get(event.pointerId)
    if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) >= 5) press.dragged = true
    if (press?.dragged) {
      this.canvas.classList.add('dragging')
      this.point = null
      this.setHover(null)
    } else if (event.pointerType !== 'touch') {
      this.point = { x: event.clientX, y: event.clientY }
    }
    this.schedule()
  }

  private pointerUp = (event: PointerEvent) => {
    if (this.endless) { this.endless.up(event); return }
    const press = this.presses.get(event.pointerId)
    this.presses.delete(event.pointerId)
    if (!this.presses.size) this.canvas.classList.remove('dragging')
    if (!press || press.dragged || Math.hypot(event.clientX - press.x, event.clientY - press.y) >= 5) return
    const id = this.pick(event.clientX, event.clientY)
    if (id !== null && id === press.id) this.act(id, press.flag || event.shiftKey)
  }

  private cancelPress = (event: PointerEvent) => {
    if (this.endless) { this.endless.cancel(event); return }
    this.presses.delete(event.pointerId)
    if (!this.presses.size) this.canvas.classList.remove('dragging')
  }

  private schedule = () => {
    if (!this.frame && !this.drawing) this.frame = requestAnimationFrame(this.draw)
  }

  private invalidate = () => {
    this.dirty = true
    this.schedule()
  }

  private render() {
    this.renderer.render(this.world, this.camera)
    this.canvas.dataset.frameCount = String(++this.renderedFrames)
  }

  private draw = (time: number) => {
    this.frame = 0
    this.drawing = true
    const instant = this.instantMotion
    const spin = this.canSpin
    const angle = spin && this.spinTime ? -.12 * Math.max(0, time - this.spinTime) / 1000 : 0
    this.spinTime = spin ? time : 0
    if (this.endless) {
      if (angle) this.endless.turnIdle(angle)
      if (this.endless.draw(time, instant)) this.render()
      this.dirty = false
      this.drawing = false
      if (spin || this.endless.animating) this.schedule()
      return
    }
    if (angle) {
      this.camera.position.sub(this.controls.target).applyAxisAngle(vertical, angle).add(this.controls.target)
      this.dirty = true
    }
    if (this.cage.advanceReveals(time, instant)) this.dirty = true
    if (this.cage.advanceEffects(time, instant)) this.dirty = true
    if (this.flight) {
      const { start, duration, from, toPhi, turn, fromZoom, toZoom, fromFocus, toFocus, locate } = this.flight
      const t = instant || duration <= 0 ? 1 : Math.min(1, Math.max(0, (time - start) / duration))
      const eased = t * t * (3 - 2 * t)
      this.orbit.set(from.radius, from.phi + (toPhi - from.phi) * eased, from.theta + turn * eased)
      this.controls.target.lerpVectors(fromFocus, toFocus, eased)
      this.camera.up.lerpVectors(this.flight.fromUp, this.flight.toUp, eased).normalize()
      this.camera.position.setFromSpherical(this.orbit).applyQuaternion(toWorldAxes).add(this.controls.target)
      this.camera.zoom = fromZoom + eased * (toZoom - fromZoom)
      this.camera.updateProjectionMatrix()
      this.dirty = true
      if (t === 1) {
        this.flight = null
        if (locate !== undefined && !instant) this.cage.pulseRing(locate, time)
      }
    }
    const moved = this.controls.update()
    if (this.dirty) {
      const pixelsPerUnit = this.canvas.clientHeight * this.camera.zoom / (this.camera.top - this.camera.bottom)
      this.cage.alignView(this.direction.subVectors(this.camera.position, this.controls.target).normalize(), pixelsPerUnit)
    }
    if (this.point && !this.presses.size) this.setHover(this.pick(this.point.x, this.point.y))
    if (this.dirty) this.render()
    this.dirty = false
    this.drawing = false
    if (spin || this.flight || this.cage.animating || (moved && this.controls.enableDamping)) this.schedule()
  }

  dispose() {
    this.listeners.abort()
    this.observer.disconnect()
    this.controls.removeEventListener('change', this.invalidate)
    this.controls.dispose()
    cancelAnimationFrame(this.frame)
    this.endless?.dispose()
    this.cage.dispose()
    this.world.environment = null
    this.environment.dispose()
    this.renderer.dispose()
  }
}
