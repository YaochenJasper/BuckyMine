import {
  BufferGeometry, Color, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group, InstancedMesh,
  Material, Mesh, MeshBasicMaterial, MeshStandardMaterial, SphereGeometry, Sprite,
  TorusGeometry, Vector3, type Texture,
} from 'three'
import type { Ring, TopologyMesh, TopologyMeta, Vec3 } from '../core/fullerene'
import type { CellView } from '../core/game'
import type { Hint } from '../core/solver'
import { glyphFor, LabelAtlas } from './labels'
import { CarbonFrame, displayMesh } from './carbonFrame'
import { UnrollGuides } from './unrollGuides'

const v3 = (p: Vec3) => new Vector3(p.x, p.y, p.z)
const inlayLift = 0.0011
const revealDurationMs = 150
const locateDurationMs = 600
const hidden: CellView = { state: 'hidden' }
const lowRisk = new Color('#10b981'), mediumRisk = new Color('#f59e0b'), highRisk = new Color('#ff3b4f')
type RingAccent = Pick<Hint, 'action' | 'targets' | 'sourceCells'>
const conductionTint = new Color(1.34, 1.55, 1.8)

export function isFrontier(face: Ring, cells: readonly CellView[]) {
  return cells[face.id]?.state === 'hidden' && face.neighbors.some(id => cells[id]?.state === 'revealed')
}

function panelFinishes(environment?: Texture) {
  const graphite = { metalness: 0.16, roughness: 0.58, envMap: environment ?? null, envMapIntensity: 0.42 }
  return {
    triangle: new MeshStandardMaterial({ ...graphite, color: '#514748', emissive: '#1d1718' }),
    polygon: new MeshStandardMaterial({ ...graphite, color: '#4b4a40', emissive: '#1a1913' }),
    square: new MeshStandardMaterial({ ...graphite, color: '#35494c', emissive: '#10191c' }),
    hexagon: new MeshStandardMaterial({ ...graphite, color: '#3b4351', emissive: '#12161d' }),
    pentagon: new MeshStandardMaterial({ ...graphite, color: '#4a4650', emissive: '#18151b' }),
    heptagon: new MeshStandardMaterial({ ...graphite, color: '#454052', emissive: '#1b1420' }),
    octagon: new MeshStandardMaterial({ ...graphite, color: '#414c53', emissive: '#141a1d' }),
    empty: new MeshStandardMaterial({
      ...graphite, color: '#05070b', metalness: 0, roughness: 0.96, envMapIntensity: 0.035,
    }),
    clue: new MeshStandardMaterial({ ...graphite, color: '#0d1118', metalness: 0.04, roughness: 0.86, envMapIntensity: 0.08 }),
    flag: new MeshStandardMaterial({ ...graphite, color: '#302521', roughness: 0.65 }),
    mine: new MeshStandardMaterial({ ...graphite, color: '#2e1b20', roughness: 0.72 }),
  }
}

function traceMaterials() {
  const ink = (color: string, opacity = 1) => new MeshBasicMaterial({
    color, toneMapped: false, transparent: true, opacity, depthWrite: false,
  })
  return {
    triangle: ink('#cb8d74', .9), polygon: ink('#c5b583', .88),
    square: ink('#69a7ab', .82), pentagon: ink('#947456', .78), hexagon: ink('#c2cbd5', .21),
    heptagon: ink('#9274b0', .80), octagon: ink('#a0c2c8', .78), flag: ink('#ff5a36'), mine: ink('#ff4757'),
    hover: ink('#eef2f7'), adjacent: ink('#96a2b0', 0.44), unknown: ink('#a8b3bf', 0.67), subdued: ink('#78818c', 0.30),
    source: ink('#e8a848'), safe: ink('#a5c9b5'), mark: ink('#ff5a36'), guess: ink('#b9a6cc'),
  }
}

function vectors(geometry: BufferGeometry, attribute: string, points: Vector3[]) {
  let buffer = geometry.getAttribute(attribute)
  if (!buffer) {
    buffer = new Float32BufferAttribute(points.length * 3, 3)
    geometry.setAttribute(attribute, buffer)
  }
  points.forEach((p, i) => buffer.setXYZ(i, p.x, p.y, p.z))
  buffer.needsUpdate = true
}

// Both rims follow the fan triangles, including on curved and twisted rings.
function inlay(center: Vector3, corners: Vector3[], normal: Vector3, outer: number, inner: number,
  result = new BufferGeometry()) {
  let buffer = result.getAttribute('position')
  if (!buffer) {
    buffer = new Float32BufferAttribute(corners.length * 6, 3)
    result.setAttribute('position', buffer)
    const indices: number[] = []
    corners.forEach((_, i) => {
      const next = (i + 1) % corners.length
      indices.push(2 * i, 2 * next, 2 * i + 1, 2 * next, 2 * next + 1, 2 * i + 1)
    })
    result.setIndex(indices)
  }
  corners.forEach((corner, i) => {
    for (let side = 0; side < 2; side++) {
      const scale = side ? inner : outer
      buffer.setXYZ(i * 2 + side,
        center.x + (corner.x - center.x) * scale + normal.x * inlayLift,
        center.y + (corner.y - center.y) * scale + normal.y * inlayLift,
        center.z + (corner.z - center.z) * scale + normal.z * inlayLift)
    }
  })
  buffer.needsUpdate = true
  result.boundingSphere = null
  return result
}

function panelShape(face: Ring, meta: TopologyMeta, vertexNormals: Map<Vec3, Vector3[]>, walls: number[]) {
  const anchor = v3(face.center), normal = v3(face.normal)
  // Keep each mesh in ring-local coordinates so contraction is about its own center.
  const lip = face.vertices.map(p => v3(p).sub(anchor).multiplyScalar(0.960))
  const size = lip[0].length()
  const legacyCrown = meta.id === 'c60' || meta.id === 'c240'
  const center = legacyCrown ? anchor.clone().setLength(Math.max(0.969, anchor.length() + 0.003)).sub(anchor)
    : meta.surface === 'sphere' ? normal.clone().multiplyScalar(.003) : new Vector3()
  const top = lip.map(p => center.clone().lerp(p, 0.968).addScaledVector(normal, size * 0.014))
  const points = [center, ...top], indices: number[] = []
  const normals = [normal, ...face.vertices.map(p => {
    const smooth = new Vector3()
    // The Möbius seam has no globally consistent normal. Average in this ring's local orientation.
    for (const n of vertexNormals.get(p)!) smooth.addScaledVector(n, normal.dot(n) < 0 ? -1 : 1)
    return normal.clone().lerp(smooth.normalize(), 0.72).normalize()
  })]

  lip.forEach((p, i) => {
    const next = (i + 1) % lip.length, q = lip[next]
    indices.push(0, i + 1, next + 1)
    const first = points.length
    const bevelNormal = p.clone().sub(top[i]).cross(q.clone().sub(p)).normalize()
    points.push(top[i], p, q, top[next])
    normals.push(bevelNormal, bevelNormal, bevelNormal, bevelNormal)
    indices.push(first, first + 1, first + 2, first, first + 2, first + 3)

    if (!meta.doubleSided) {
      const lowerP = p.clone().addScaledVector(normal, -0.041), lowerQ = q.clone().addScaledVector(normal, -0.041)
      for (const v of [p, q, lowerQ, p, lowerQ, lowerP]) walls.push(anchor.x + v.x, anchor.y + v.y, anchor.z + v.z)
    }
  })
  const bounds = top.map((p, i) => {
    const edge = top[(i + 1) % top.length].clone().sub(p)
    return { edge, area: edge.clone().cross(p.clone().negate()), lengthSq: edge.lengthSq() }
  })
  return { points, normals, indices, center, top, normal, anchor, bounds, offsets: [center, ...lip, ...top], size }
}

type PanelShape = ReturnType<typeof panelShape>

function plateGeometry(shape: PanelShape, plate = new BufferGeometry()) {
  if (!plate.index) plate.setIndex(shape.indices)
  vectors(plate, 'position', shape.points)
  vectors(plate, 'normal', shape.normals)
  plate.boundingSphere = null
  return plate
}

function makeSurface(face: Ring, shape: PanelShape, finish: MeshStandardMaterial, ink: MeshBasicMaterial,
  atlas: LabelAtlas, defect: boolean) {
  const { center, top, normal, anchor } = shape
  const plate = plateGeometry(shape)
  const panel = new Mesh(plate, finish)
  panel.position.copy(anchor)
  panel.userData.ringId = face.id
  const markInner = defect ? .912 : face.kind === 'hexagon' ? .953 : face.kind === 'pentagon' ? .948 : .931
  const mark = new Mesh(inlay(center, top, normal, 0.963, markInner), ink)
  const outline = new Mesh(inlay(center, top, normal, 0.903, 0.866), ink)
  const riskRim = new Mesh(inlay(center, top, normal, 0.822, 0.792), ink.clone())
  const glow = new Mesh(inlay(center, top, normal, 0.997, 0.943), ink.clone())
  const riskFinish = finish.clone()
  outline.visible = riskRim.visible = glow.visible = false
  mark.renderOrder = outline.renderOrder = 3
  riskRim.renderOrder = 2
  riskRim.material.opacity = 0.9
  glow.renderOrder = 4
  panel.add(mark, outline, riskRim, glow)
  panel.updateMatrixWorld()
  const label = new Sprite(atlas.blank)
  label.renderOrder = 5
  label.visible = false

  return {
    panel, mark, markInner, outline, riskRim, riskFinish, glow, label, shape,
    face, displayed: hidden as CellView, glyph: '', reveal: 0, lift: 0, flagScale: 1,
  }
}

type Surface = ReturnType<typeof makeSurface>

function moveSurface(surface: Surface, shape: PanelShape) {
  surface.shape = shape
  const { center, top, normal } = shape
  plateGeometry(shape, surface.panel.geometry)
  inlay(center, top, normal, .963, surface.markInner, surface.mark.geometry)
  inlay(center, top, normal, .903, .866, surface.outline.geometry)
  inlay(center, top, normal, .822, .792, surface.riskRim.geometry)
  inlay(center, top, normal, .997, .943, surface.glow.geometry)
}

interface Resonance {
  outcome: 'won' | 'lost'
  start: number
  duration: number
  spacing: number
  localDuration: number
  layers: Int16Array
  strength: Float32Array
  bondTint: Color
  autoFlags: Set<number>
}

function distancesFrom(faces: readonly Ring[], origins: readonly number[]) {
  const distance = new Int16Array(faces.length).fill(-1)
  const queue: number[] = []
  for (const id of origins) {
    if (faces[id] && distance[id] < 0) {
      distance[id] = 0
      queue.push(id)
    }
  }
  for (let head = 0; head < queue.length; head++) {
    const id = queue[head]
    for (const neighbor of faces[id].neighbors) {
      if (distance[neighbor] >= 0) continue
      distance[neighbor] = distance[id] + 1
      queue.push(neighbor)
    }
  }
  return distance
}

export class CarbonCage {
  readonly group = new Group()
  readonly pickables: Mesh[] = []
  readonly radius: number
  readonly flatBounds?: { width: number; height: number }
  private readonly atlas = new LabelAtlas()
  private readonly finishes: ReturnType<typeof panelFinishes>
  private readonly traces = traceMaterials()
  private readonly surfaces: Surface[]
  private readonly frame: CarbonFrame
  private readonly atoms: InstancedMesh<SphereGeometry, MeshStandardMaterial>
  private readonly bonds: InstancedMesh<CylinderGeometry, MeshStandardMaterial>
  private core?: Mesh<BufferGeometry, MeshBasicMaterial>
  private wells?: BufferGeometry
  private readonly guides?: UnrollGuides
  private readonly bondInk = new Color()
  private cells: readonly CellView[] = []
  private riskMap: ReadonlyMap<number, number> | null = null
  private readonly revealStarts = new Map<number, number>()
  private addedFlags = new Set<number>()
  private readonly conduction: Float32Array
  private resonance: Resonance | null = null
  private locator: { id: number; start: number } | null = null
  private hover: number | null = null
  private hint: RingAccent | null = null

  constructor(readonly topology: TopologyMesh, environment?: Texture, readonly metallicTube = false) {
    const { meta } = topology
    this.conduction = new Float32Array(metallicTube ? topology.faces.length : 0)
    this.finishes = panelFinishes(environment)
    this.frame = new CarbonFrame(displayMesh(topology))
    this.radius = Math.max(...this.frame.points.map(p => p.length()))
    if (meta.surface === 'sphere' || meta.surface === 'cylinder' || meta.surface === 'torus') {
      let solid: BufferGeometry
      if (meta.surface === 'torus') {
        // The playable tube has major radius .78, minor radius .33, and its axis is world Y.
        solid = new TorusGeometry(.78, meta.innerCoreRadius ?? .254, 28, 96).rotateX(Math.PI / 2)
      } else if (meta.surface === 'sphere') solid = new SphereGeometry(meta.innerCoreRadius ?? .915, 48, 32)
      else {
        const r = Math.min(meta.innerCoreRadius!, ...topology.faces.map(f => Math.hypot(f.center.x, f.center.z) - .043))
        solid = new CylinderGeometry(r, r, meta.innerCoreHeight!, 80)
      }
      // Unlit caps preserve the dark open mouth under every studio light. The same solid blocks picking.
      const core = new Mesh(solid, new MeshBasicMaterial({ color: '#07080b', toneMapped: false }))
      core.name = 'obsidian-core'
      this.core = core
      core.position.y = meta.innerCoreCenterY ?? 0
      this.group.add(core)
      this.pickables.push(core)
    }
    if (meta.doubleSided || meta.surface === 'cylinder') {
      for (const material of Object.values(this.finishes)) material.side = DoubleSide
    }
    if (meta.doubleSided || topology.unroll) for (const material of Object.values(this.traces)) material.side = DoubleSide

    const vertexNormals = this.frame.vertexNormals()
    const walls: number[] = []
    this.surfaces = this.faces.map(face => makeSurface(face, panelShape(face, meta, vertexNormals, walls),
      this.finishes[face.kind], this.traces[face.kind], this.atlas, this.defectRing(face)))
    for (const { panel, label } of this.surfaces) {
      this.group.add(panel, label)
      this.pickables.push(panel)
    }
    // The fixed inner bevel stays with the bonds as its floor recedes.
    if (walls.length) {
      const wells = new BufferGeometry()
      wells.setAttribute('position', new Float32BufferAttribute(walls, 3))
      wells.computeVertexNormals()
      this.wells = wells
      this.group.add(new Mesh(wells, new MeshStandardMaterial({ color: '#191d23', metalness: 0.24, roughness: 0.69 })))
    }

    const tube = meta.surface === 'cylinder'
    this.atoms = new InstancedMesh(new SphereGeometry(1, 16, 12),
      new MeshStandardMaterial({ color: tube ? metallicTube ? '#f5dfa4' : '#d4e7f9' : '#d5dce6',
        metalness: 0.74, roughness: 0.28 }), this.frame.points.length)
    const frame = tube ? metallicTube ? { color: '#d8ab56', metalness: 0.78, roughness: 0.24 }
      : { color: '#79a5cc', metalness: 0.72, roughness: 0.28 }
      : { color: '#8c96a6', metalness: 0.68, roughness: 0.30 }
    this.bonds = new InstancedMesh(new CylinderGeometry(1, 1, 1, 12), new MeshStandardMaterial(frame), this.frame.bonds.length)
    this.frame.bonds.forEach((_, i) => this.bonds.setColorAt(i, this.bondInk))
    this.frame.writeInstances(this.atoms, this.bonds)
    this.group.add(this.bonds, this.atoms)
    if (topology.unroll) {
      const points = [...topology.flatFaces!.flatMap(f => f.vertices), ...(topology.chiralVector ?? []),
        ...(topology.gluingArrows ?? []).flat()]
      this.flatBounds = {
        width: 2 * Math.max(...points.map(p => Math.abs(p.x))) + .10,
        height: 2 * Math.max(...points.map(p => Math.abs(p.y))) + .10,
      }
      this.guides = new UnrollGuides(topology, this.frame)
      this.group.add(this.guides.group)
    }
  }

  get faces() { return this.frame.faces }
  get fraction() { return this.frame.fraction }
  get doubleSided() { return this.topology.meta.doubleSided || this.fraction > 0 }

  setUnroll(fraction: number) {
    if (!this.frame.setFraction(fraction)) return
    const normals = this.frame.vertexNormals(), walls: number[] = []
    this.surfaces.forEach(s => moveSurface(s, panelShape(s.face, this.topology.meta, normals, walls)))
    this.frame.writeInstances(this.atoms, this.bonds)
    if (this.wells) {
      const attribute = this.wells.getAttribute('position')
      attribute.array.set(walls)
      attribute.needsUpdate = true
      this.wells.boundingSphere = null
      this.wells.computeVertexNormals()
    }
    if (this.core) {
      const closed = Math.max(0, 1 - fraction / .38)
      this.core.scale.set(Math.max(.001, closed), .85 + .15 * closed, Math.max(.001, closed))
      this.core.material.transparent = fraction > 0
      this.core.material.opacity = closed
      this.core.visible = closed > 0
      this.core.layers.set(this.core.visible ? 0 : 1)
      this.core.updateMatrixWorld()
    }
    this.guides?.update(fraction)
  }

  setCells(cells: readonly CellView[], animate: boolean, origins: readonly number[] = []) {
    const previous = this.cells
    this.addedFlags = new Set(cells.flatMap((cell, id) =>
      cell.state === 'flagged' && previous[id]?.state === 'hidden' ? [id] : []))
    this.cells = cells
    if (this.locator && cells[this.locator.id]?.state !== 'hidden') this.cancelLocator()
    if (!animate) this.revealStarts.clear()
    const opened = animate ? cells.flatMap((cell, id) =>
      cell.state === 'revealed' && previous[id]?.state === 'hidden' ? [id] : []) : []
    const layers = opened.length && origins.length ? distancesFrom(this.topology.faces, origins) : null
    const now = performance.now()
    const spacing = this.metallicTube ? 12 : 18
    for (const id of opened) this.revealStarts.set(id, now + spacing * Math.max(0, layers?.[id] ?? 0))
    this.surfaces.forEach((surface, id) => {
      const cell = cells[id]
      if (cell.state === 'revealed' && this.revealStarts.has(id)) {
        if (this.riskMap && surface.displayed.state === 'hidden') this.display(surface, surface.displayed)
        return
      }
      this.revealStarts.delete(id)
      this.display(surface, cell)
      surface.reveal = cell.state === 'revealed' ? 1 : 0
    })
  }

  setRiskMap(map: ReadonlyMap<number, number> | null) {
    if (!map && !this.riskMap) return
    this.riskMap = map
    for (const surface of this.surfaces) this.display(surface, surface.displayed)
  }

  private defectRing(face: Ring) {
    return !!this.topology.meta.stoneWalesSteps && (face.kind === 'pentagon' || face.kind === 'heptagon')
  }

  private display(surface: Surface, cell: CellView) {
    surface.displayed = cell
    const { finishes, traces } = this
    const { face, riskRim, riskFinish } = surface
    let finish = finishes[face.kind]
    let engraving: MeshBasicMaterial | null = traces[face.kind]
    riskRim.visible = false
    if (cell.state === 'revealed') {
      finish = cell.clue ? finishes.clue : finishes.empty
      if (!this.defectRing(face)) engraving = null
    } else if (cell.state === 'flagged') {
      finish = finishes.flag
      engraving = traces.flag
    } else if (cell.state !== 'hidden') {
      finish = finishes.mine
      engraving = traces.mine
    } else if (this.riskMap && this.cells[face.id]?.state === 'hidden') {
      const p = this.riskMap.get(face.id)
      if (p !== undefined && Number.isFinite(p) && isFrontier(face, this.cells)) {
        const t = Math.max(0, Math.min(1, p))
        const color = riskRim.material.color
        if (t <= 0.5) color.lerpColors(lowRisk, mediumRisk, 2 * t)
        else color.lerpColors(mediumRisk, highRisk, 2 * t - 1)
        riskFinish.emissive.copy(color)
        riskFinish.emissiveIntensity = 0.18
        riskRim.visible = true
        finish = riskFinish
      }
    }
    surface.panel.material = finish
    surface.panel.renderOrder = finish === finishes.empty ? 1 : 0
    surface.mark.visible = engraving !== null
    if (engraving) surface.mark.material = engraving
    surface.glyph = glyphFor(cell)
    surface.label.material = surface.glyph ? this.atlas.material(surface.glyph) : this.atlas.blank
  }

  get animating() { return this.revealStarts.size > 0 || !!this.resonance || !!this.locator }

  advanceReveals(time: number, instant: boolean) {
    let changed = false, relight = false
    for (const [id, start] of this.revealStarts) {
      if (!instant && time < start) continue
      const surface = this.surfaces[id]
      if (surface.displayed.state !== 'revealed') {
        this.display(surface, this.cells[id])
        relight = true
      }
      const t = instant ? 1 : Math.min(1, (time - start) / revealDurationMs)
      if (this.metallicTube) this.conduction[id] = t === 1 ? 0 : Math.sin(Math.PI * t)
      surface.reveal = 1 - (1 - t) ** 3
      changed = true
      if (t === 1) this.revealStarts.delete(id)
    }
    if (relight) this.accents(this.hover, this.hint)
    if (changed && this.metallicTube && !this.resonance) this.tintBonds(this.conduction, conductionTint)
    return changed
  }

  pulseRing(id: number, start: number) {
    this.cancelLocator()
    if (this.resonance) return
    this.surfaces[id].glow.material.color.set(0xffffff)
    this.locator = { id, start }
  }

  cancelLocator() {
    if (!this.locator) return
    this.surfaces[this.locator.id].glow.visible = false
    this.locator = null
  }

  clearEffects() {
    this.cancelLocator()
    this.conduction.fill(0)
    this.resonance = null
    for (const surface of this.surfaces) {
      surface.glow.visible = false
      surface.lift = 0
      surface.flagScale = 1
    }
    const colors = this.bonds.instanceColor!
    colors.array.fill(1)
    colors.needsUpdate = true
  }

  playOutcome(outcome: 'won' | 'lost', origin: number) {
    this.clearEffects()
    if (!this.topology.faces[origin]) return
    const layers = distancesFrom(this.topology.faces, [origin])
    const won = outcome === 'won'
    if (!won) {
      for (let id = 0; id < layers.length; id++) {
        if (layers[id] > 2) layers[id] = -1
      }
    }
    const duration = won ? 900 : 420
    const farthest = Math.max(...layers)
    const spacing = won ? Math.min(45, (duration - 220) / Math.max(1, farthest)) : 78
    const tint = won ? new Color(this.metallicTube ? '#f4db9e' : '#daefff') : highRisk
    for (const surface of this.surfaces) surface.glow.material.color.copy(tint)
    const base = this.bonds.material.color
    this.resonance = {
      outcome, start: performance.now(), duration, spacing, localDuration: duration - farthest * spacing, layers,
      strength: new Float32Array(layers.length), bondTint: new Color(tint.r / base.r, tint.g / base.g, tint.b / base.b),
      autoFlags: won ? this.addedFlags : new Set(),
    }
    for (const id of this.resonance.autoFlags) this.surfaces[id].flagScale = 0
  }

  advanceEffects(time: number, instant: boolean) {
    if (this.locator) {
      const { id, start } = this.locator
      const t = Math.max(0, (time - start) / locateDurationMs)
      if (instant || time >= start + locateDurationMs) this.cancelLocator()
      else {
        const glow = this.surfaces[id].glow
        glow.visible = true
        glow.material.opacity = Math.sin(2 * Math.PI * t) ** 2
      }
      return true
    }
    const wave = this.resonance
    if (!wave) return false
    const elapsed = time - wave.start
    if (instant || time >= wave.start + wave.duration) {
      this.clearEffects()
      return true
    }
    const won = wave.outcome === 'won'
    this.surfaces.forEach((surface, id) => {
      const layer = wave.layers[id]
      if (layer < 0) return
      const t = Math.max(0, Math.min(1, (elapsed - layer * wave.spacing) / wave.localDuration))
      if (wave.autoFlags.has(id)) {
        const enter = Math.min(1, 2 * t)
        surface.flagScale = enter * enter * (3 - 2 * enter)
      }
      const pulse = t === 1 ? 0 : Math.sin(Math.PI * (2 * t - t * t))
      const strength = pulse * (won ? 1 : 1 - 0.16 * layer)
      wave.strength[id] = strength
      surface.glow.visible = strength > 0
      surface.glow.material.opacity = strength * 0.95
      surface.lift = strength * Math.min(0.025, surface.shape.size * 0.15) * (won ? 1 : -0.55)
    })
    // The carbon bonds are shared by adjacent rings. The brighter incident ring drives each bond once.
    this.tintBonds(wave.strength, wave.bondTint)
    return true
  }

  private tintBonds(strengths: Float32Array, tint: Color) {
    this.frame.owners.forEach((owners, index) => {
      let strength = 0
      for (const id of owners) strength = Math.max(strength, strengths[id])
      this.bondInk.setRGB(1 + strength * (tint.r - 1), 1 + strength * (tint.g - 1), 1 + strength * (tint.b - 1))
      this.bonds.setColorAt(index, this.bondInk)
    })
    this.bonds.instanceColor!.needsUpdate = true
  }

  accents(hover: number | null, hint: RingAccent | null) {
    this.hover = hover
    this.hint = hint
    const nearby = hover === null ? [] : this.topology.faces[hover].neighbors
    const anchor = hover === null ? null : this.surfaces[hover].displayed
    const emphasizeHidden = anchor?.state === 'revealed' && anchor.clue > 0
    const traces = this.traces
    this.surfaces.forEach(({ outline, displayed }, id) => {
      let accent: MeshBasicMaterial | null = null
      if (nearby.includes(id)) {
        accent = emphasizeHidden ? (displayed.state === 'hidden' ? traces.unknown : traces.subdued) : traces.adjacent
      }
      if (id === hover) accent = traces.hover
      if (hint?.sourceCells.includes(id)) accent = traces.source
      if (hint?.targets.includes(id)) {
        accent = { reveal: traces.safe, flag: traces.mark, guess: traces.guess }[hint.action]
      }
      outline.visible = accent !== null
      if (accent) outline.material = accent
    })
  }

  alignView(eye: Vector3, pixelsPerUnit: number) {
    const both = this.doubleSided
    for (const { panel, mark, outline, riskRim, glow, label, glyph, shape, reveal, lift, flagScale } of this.surfaces) {
      const { normal, anchor, bounds, offsets, size } = shape
      const incidence = normal.dot(eye), sign = both && incidence < 0 ? -1 : 1
      // Reverse the recess continuously when crossing the edge of a two-sided sheet.
      const depthSide = both ? Math.max(-1, Math.min(1, incidence / 0.22)) : 1
      const depth = (glyph ? 0.018 : 0.036) * reveal
      const scale = 1 - (glyph ? 0.046 : 0.082) * reveal
      panel.scale.setScalar(scale)
      panel.position.copy(anchor).addScaledVector(normal, (lift - depth) * depthSide)
      if (both) {
        mark.position.copy(normal).multiplyScalar((depthSide - 1) * inlayLift)
        outline.position.copy(mark.position)
        riskRim.position.copy(mark.position)
        glow.position.copy(mark.position)
      }
      panel.updateMatrixWorld()
      label.visible = false
      if (!glyph || sign * incidence <= 0) continue
      // Fit the upright digit inside the projected moving panel, even close to its silhouette.
      let fitted = size
      for (const { edge, area, lengthSq } of bounds) {
        const projectedLength = Math.sqrt(Math.max(1e-12, lengthSq - edge.dot(eye) ** 2))
        fitted = Math.min(fitted, 1.62 * sign * area.dot(eye) / projectedLength)
      }
      fitted *= scale
      if (fitted * pixelsPerUnit < 11) continue
      let front = 0
      for (const offset of offsets) front = Math.max(front, offset.dot(eye))
      label.visible = true
      label.scale.setScalar(fitted * flagScale)
      label.position.copy(panel.position).addScaledVector(eye, front * scale + 0.004)
      if (both) label.position.addScaledVector(normal, sign * 0.002)
    }
  }

  dispose() {
    this.group.removeFromParent()
    this.revealStarts.clear()
    const materials = new Set<Material>([...Object.values(this.finishes), ...Object.values(this.traces)])
    for (const surface of this.surfaces) materials.add(surface.riskFinish)
    this.group.traverse(object => {
      if (object instanceof Mesh) {
        object.geometry.dispose()
        materials.add(object.material)
        if (object instanceof InstancedMesh) object.dispose()
      }
    })
    materials.forEach(material => material.dispose())
    this.atlas.dispose()
  }
}
