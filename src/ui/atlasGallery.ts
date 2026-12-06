import { ATLAS_CATALOG, type AtlasEntry, type AtlasId } from '../core/atlas'
import { atlasSpecimen } from '../core/topologies'
import type { Ring, TopologyMesh, Vec3 } from '../core/fullerene'
import './atlasGallery.css'

const categories = { cage: '封闭碳笼', exotic: '奇异碳网', manifold: '拓扑曲面', endless: '无尽生长' } as const
const ringInk: Record<Ring['kind'], string> = {
  triangle: '#d29982', polygon: '#b9ae83',
  square: '#91b9bf', pentagon: '#b18b73', hexagon: '#8491a3', heptagon: '#ae93c1', octagon: '#b4c8cd',
}

/** Small orthographic portraits drawn from the very same rings as the playable board. */
export function drawSpecimen(canvas: HTMLCanvasElement, mesh: TopologyMesh, size = 66) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const w = size, h = size, ratio = Math.min(3, window.devicePixelRatio || 1)
  canvas.width = Math.round(w * ratio)
  canvas.height = Math.round(h * ratio)
  ctx.scale(ratio, ratio)
  const plane = mesh.meta.surface === 'plane'
  const yaw = plane ? 0.08 : 0.57, pitch = plane ? -0.22 : mesh.meta.surface === 'torus' ? -0.63 : -0.37
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch)
  const projected = new Map<Vec3, Vec3>()
  for (const { vertices } of mesh.faces) for (const p of vertices) {
    if (projected.has(p)) continue
    const x = cy * p.x + sy * p.z, z = cy * p.z - sy * p.x
    projected.set(p, { x, y: -(cp * p.y - sp * z), z: sp * p.y + cp * z })
  }
  const points = [...projected.values()], xs = points.map(p => p.x), ys = points.map(p => p.y)
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys)
  const scale = Math.min((w - 6) / (maxX - minX), (h - 6) / (maxY - minY))
  ctx.translate((w - (maxX + minX) * scale) / 2, (h - (maxY + minY) * scale) / 2)
  ctx.scale(scale, scale)
  const faces = mesh.faces.map(face => {
    const vertices = face.vertices.map(v => projected.get(v)!)
    return { vertices, kind: face.kind, z: vertices.reduce((sum, p) => sum + p.z, 0) / vertices.length }
  }).sort((a, b) => a.z - b.z)
  ctx.lineWidth = (faces.length > 100 ? 0.52 : 0.78) * Math.sqrt(size / 66) / scale
  ctx.lineJoin = 'round'
  for (const [i, face] of faces.entries()) {
    const tone = Math.round(18 + 27 * i / faces.length)
    ctx.fillStyle = `rgb(${tone},${tone + 4},${tone + 10})`
    ctx.strokeStyle = ringInk[face.kind]
    ctx.beginPath()
    face.vertices.forEach((p, j) => j ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
  }
}

function makeCard(entry: AtlasEntry) {
  const card = document.createElement('button')
  card.type = 'button'
  card.className = 'atlas-card'
  card.dataset.atlasId = entry.id
  const canvas = document.createElement('canvas')
  canvas.setAttribute('aria-hidden', 'true')
  drawSpecimen(canvas, atlasSpecimen(entry.id))
  const details = document.createElement('span')
  details.className = 'atlas-details'
  const formula = document.createElement('span'), sub = document.createElement('sub')
  formula.className = 'atlas-formula'
  sub.textContent = entry.formulaSub
  formula.append(entry.formulaSymbol, sub)
  const name = document.createElement('strong'), system = document.createElement('span')
  name.textContent = entry.name
  system.className = 'atlas-system'
  system.textContent = entry.ringSystem
  details.append(formula, name, system)
  const provenance = document.createElement('span'), summary = document.createElement('span')
  provenance.className = 'atlas-provenance'
  provenance.dataset.origin = entry.provenance
  provenance.textContent = entry.provenance
  summary.className = 'atlas-summary'
  summary.textContent = entry.summary
  card.append(canvas, details, summary, provenance)
  return card
}

export function populateAtlas(container: HTMLElement) {
  if (container.childElementCount) return
  for (const category of Object.keys(categories) as (keyof typeof categories)[]) {
    const entries = ATLAS_CATALOG.filter(entry => entry.category === category)
    const section = document.createElement('section'), title = document.createElement('h3'), cards = document.createElement('div')
    section.dataset.category = category
    title.textContent = categories[category]
    const count = document.createElement('small')
    count.textContent = String(entries.length)
    title.append(count)
    cards.className = 'atlas-cards'
    cards.append(...entries.map(makeCard))
    section.append(title, cards)
    container.append(section)
  }
}

export function markAtlasSelection(container: HTMLElement, selected: AtlasId | 'conway') {
  for (const card of container.querySelectorAll<HTMLButtonElement>('[data-atlas-id]')) {
    card.setAttribute('aria-pressed', String(card.dataset.atlasId === selected))
  }
}
