import {
  CanvasTexture, DynamicDrawUsage, Float32BufferAttribute, InstancedBufferAttribute,
  InstancedBufferGeometry, Mesh, ShaderMaterial, Vector2,
} from 'three'
import type { EndlessGraphene } from '../core/endlessGraphene'
import { graphenePatch, graphenePosition } from '../core/hexMesh'
import { glyphFor, LabelAtlas } from './labels'
import type { WorldHint } from './endlessSession'

const rise = Math.sqrt(3)
const glyphs = ['', '1', '2', '3', '4', '5', '6', 'flagged', 'mine', 'exploded', 'flaggedMine', 'wrongFlag']
const around = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]]

export function flatPosition(key: string) {
  const [q, r] = key.split(',').map(Number)
  return new Vector2(...graphenePosition(q, r))
}

export function flatKey(x: number, y: number) {
  const a = x / 1.5, b = y / rise - a / 2, c = -a - b
  let q = Math.round(a), r = Math.round(b)
  const s = Math.round(c)
  const dq = Math.abs(q - a), dr = Math.abs(r - b), ds = Math.abs(s - c)
  if (dq > dr && dq > ds) q = -r - s
  else if (dr > ds) r = -q - s
  return `${q},${r}`
}

function glyphTexture() {
  const canvas = document.createElement('canvas')
  const size = 128
  canvas.width = size * 4
  canvas.height = size * 3
  const ctx = canvas.getContext('2d')!, atlas = new LabelAtlas()
  glyphs.forEach((glyph, i) => {
    if (!glyph) return
    const image = atlas.material(glyph).map!.image
    if (image instanceof HTMLCanvasElement) ctx.drawImage(image, i % 4 * size, Math.floor(i / 4) * size, size, size)
  })
  atlas.dispose()
  return new CanvasTexture(canvas)
}

function tileGeometry() {
  const g = new InstancedBufferGeometry()
  const points = [0, 0, 0], indices: number[] = []
  // All instances are lattice translations of this validated tile and its six neighbors.
  const tile = graphenePatch(1).faces.find(face => face.neighbors.length === 6)!
  for (const [i, p] of tile.vertices.entries()) {
    points.push(p.x, p.y, p.z)
    indices.push(0, i + 1, (i + 1) % 6 + 1)
  }
  g.setAttribute('position', new Float32BufferAttribute(points, 3))
  g.setIndex(indices)
  return g
}

const vertexShader = `
attribute vec2 center;
attribute vec4 style;
varying vec2 local;
varying vec4 cell;
void main() {
  cell = style;
  local = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(center + position.xy, 0., 1.);
}`

// One planar tile draws its cap, half of each shared bond, six atom sectors and a clue.
// The derivative sets line antialiasing in physical pixels across the full zoom range.
const fragmentShader = `
uniform sampler2D glyphAtlas;
varying vec2 local;
varying vec4 cell;
float line(float d, float level, float width, float aa) {
  return 1. - smoothstep(width, width + aa, abs(d - level));
}
void main() {
  vec2 p = abs(local);
  float d = max(p.y / 0.8660254, p.x + p.y * 0.5773503);
  float aa = max(0.003, fwidth(d) * 0.70);
  bool cap = cell.x < 0.5;
  bool flag = cell.x > 2.5 && cell.x < 3.5;
  vec3 face = cap ? vec3(0.231,0.263,0.318) :
      (flag ? vec3(0.225,0.154,0.147) : (cell.x > 3.5 ? vec3(0.23,0.098,0.13) :
      (cell.x < 1.5 ? vec3(0.020,0.027,0.043) : vec3(0.051,0.067,0.094))));
  float sheen = 0.5 + 0.5 * dot(local, vec2(-0.56,0.83));
  face *= 0.90 + 0.17 * sheen;
  float rim = cap ? 0.935 : 0.89;
  face = mix(face, vec3(0.055,0.068,0.09), smoothstep(rim-aa,rim+aa,d));
  if (cap) face += vec3(0.075,0.083,0.091) * (0.54 + sheen) * line(d,0.906,0.005,aa);
  if (cell.z >= 0.) {
    vec3 risk = cell.z <= 0.5 ? mix(vec3(.063,.725,.506),vec3(.961,.62,.043),2.*cell.z)
                             : mix(vec3(.961,.62,.043),vec3(1.,.23,.31),2.*cell.z-1.);
    face = mix(face, risk, 0.28 * (1. - smoothstep(.83,.89,d)));
    face = mix(face, risk, 0.92 * line(d,.83,.014,aa));
  }
  if (cell.w > 0.5 || flag || cell.x > 3.5) {
    vec3 ink = cell.w < 1.5 ? vec3(.91,.93,.95) : (cell.w < 2.5 ? vec3(.93,.68,.33) :
        (cell.w < 3.5 ? vec3(.61,.84,.70) : (cell.w < 4.5 ? vec3(1.,.38,.23) :
        (cell.w < 5.5 ? vec3(.77,.64,.87) : vec3(.48,.55,.64)))));
    if (cell.w < .5) ink = vec3(.90,.33,.25);
    face = mix(face, ink, line(d,.75,.016,aa));
  }
  // A slim silver bond and the graphite shadow beneath it separate adjacent panels.
  face = mix(face, vec3(.36,.40,.46), smoothstep(.984-aa,.996+aa,d));
  float atom = min(distance(p,vec2(1.,0.)),distance(p,vec2(.5,.8660254)));
  face = mix(face, vec3(.59,.65,.72), 1.-smoothstep(.022,.030+aa,atom));
  vec2 uv = local / 1.28 + .5;
  if (cell.y > .5 && all(greaterThan(uv,vec2(0.))) && all(lessThan(uv,vec2(1.)))) {
    vec2 tile = vec2(mod(cell.y,4.), 2.-floor(cell.y/4.));
    vec4 glyph = texture2D(glyphAtlas, (tile+uv)/vec2(4.,3.));
    face = mix(face,glyph.rgb,glyph.a);
  }
  gl_FragColor = vec4(face,1.);
}`

interface Bounds { q0: number; q1: number; j0: number; j1: number }
const wraps = (v: number, n: number) => ((v % n) + n) % n

export class GrapheneField {
  private readonly texture = glyphTexture()
  private readonly material = new ShaderMaterial({
    uniforms: { glyphAtlas: { value: this.texture } }, vertexShader, fragmentShader, toneMapped: false,
  })
  readonly mesh = new Mesh(tileGeometry(), this.material)
  private bounds: Bounds | null = null
  private centers!: InstancedBufferAttribute
  private styles!: InstancedBufferAttribute
  private capacity = 0
  private keys: string[] = []
  private accents = new Map<string, number>()
  private risks: ReadonlyMap<string, number> | null = null
  private refresh = true

  constructor(private readonly board: EndlessGraphene) { this.mesh.frustumCulled = false }

  setRisks(risks: ReadonlyMap<string, number> | null) { this.risks = risks; this.refresh = true }
  changed() { this.refresh = true }

  mark(hover: string | null, hint: WorldHint | null, locator: string | null) {
    const next = new Map<string, number>()
    if (this.board.status === 'ready') next.set(this.board.opening, 2)
    if (hover) {
      const [q, r] = hover.split(',').map(Number)
      for (const [dq, dr] of around) next.set(`${q + dq},${r + dr}`, 6)
      next.set(hover, 1)
    }
    if (hint) {
      for (const key of hint.sourceCells) next.set(key, 2)
      for (const key of hint.targets) next.set(key, { reveal: 3, flag: 4, guess: 5 }[hint.action])
    }
    if (locator) next.set(locator, 1)
    const touched = new Set([...this.accents.keys(), ...next.keys()])
    this.accents = next
    if (!this.bounds || this.refresh) return
    for (const key of touched) {
      const [q, r] = key.split(',').map(Number)
      const i = this.index(q, r + Math.floor(q / 2), this.bounds)
      if (this.keys[i] === key) this.styles.setW(i, next.get(key) ?? 0)
    }
    if (touched.size) this.styles.needsUpdate = true
  }

  private index(q: number, j: number, b: Bounds) {
    const w = b.q1 - b.q0 + 1
    return wraps(q, w) + w * wraps(j, b.j1 - b.j0 + 1)
  }

  sync(left: number, right: number, bottom: number, top: number) {
    const b = {
      q0: Math.floor(left / 1.5) - 2, q1: Math.ceil(right / 1.5) + 2,
      j0: Math.floor(bottom / rise - .5) - 2, j1: Math.ceil(top / rise) + 2
    }
    const old = this.bounds
    const w = b.q1 - b.q0 + 1, h = b.j1 - b.j0 + 1, count = w * h
    const resized = !old || old.q1 - old.q0 + 1 !== w || old.j1 - old.j0 + 1 !== h
    if (!resized && !this.refresh && old.q0 === b.q0 && old.j0 === b.j0) return count
    if (count > this.capacity) {
      this.capacity = 2 ** Math.ceil(Math.log2(count))
      this.mesh.geometry.dispose()
      this.mesh.geometry = tileGeometry()
      this.centers = new InstancedBufferAttribute(new Float32Array(2 * this.capacity), 2).setUsage(DynamicDrawUsage)
      this.styles = new InstancedBufferAttribute(new Float32Array(4 * this.capacity), 4).setUsage(DynamicDrawUsage)
      this.mesh.geometry.setAttribute('center', this.centers)
      this.mesh.geometry.setAttribute('style', this.styles)
      this.keys = new Array(this.capacity)
    }
    let moved = false
    for (let j = b.j0; j <= b.j1; j++) for (let q = b.q0; q <= b.q1; q++) {
      if (!resized && !this.refresh && q >= old.q0 && q <= old.q1 && j >= old.j0 && j <= old.j1) continue
      const r = j - Math.floor(q / 2), index = this.index(q, j, b), key = `${q},${r}`
      if (this.keys[index] !== key) {
        this.centers.setXY(index, ...graphenePosition(q, r))
        this.keys[index] = key
        moved = true
      }
      const cell = this.board.view(key)
      const state = cell.state === 'hidden' ? 0 : cell.state === 'revealed' ? (cell.clue ? 2 : 1) : cell.state === 'flagged' ? 3 : 4
      this.styles.setXYZW(index, state, glyphs.indexOf(glyphFor(cell)),
        state === 0 ? this.risks?.get(key) ?? -1 : -1, this.accents.get(key) ?? 0)
    }
    if (moved) this.centers.needsUpdate = true
    this.styles.needsUpdate = true
    this.mesh.geometry.instanceCount = count
    this.bounds = b
    this.refresh = false
    return count
  }

  dispose() {
    this.mesh.removeFromParent()
    this.mesh.geometry.dispose()
    this.material.dispose()
    this.texture.dispose()
  }
}
