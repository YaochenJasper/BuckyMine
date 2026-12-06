import { generateFullerene, type PresetId, type TopologyMesh } from './fullerene'
import { ATLAS_CATALOG, type AtlasId } from './atlas'
import { dualFullerene, rugbyFullerene, truncatedCuboctahedron } from './atlasCages'
import { biphenylene, carbonTorus, heptagonalSaddle, nanocone } from './atlasSheets'
import { developHexMesh, flatHexagon, graphenePatch, hexMesh, type UV } from './hexMesh'
import { createPresetNanotube, nanotubeMines } from './nanotube'
import { checkedEmbedding } from './geometryCheck'
import { EndlessCnt } from './endlessCnt'

export type { ModelId, TopologyMesh, TopologyMeta } from './fullerene'
export type Difficulty = 'light' | 'standard' | 'hard'
const root3 = Math.sqrt(3)
const tau = 2 * Math.PI

function graphene() {
  const radius = 4, side = 1.08 / Math.sqrt(3 * radius * (radius + 1) + 1)
  return graphenePatch(radius, side)
}

function mobius() {
  const columns = 24, period = columns * 1.5, radius = 0.88, halfWidth = 0.34
  const centers: UV[] = []
  for (let col = 0; col < columns; col++) {
    const rows = col % 2 === 0 ? 4 : 3
    for (let row = 0; row < rows; row++) centers.push([col * 1.5, (row - (rows - 1) / 2) * root3])
  }
  // Keep u unwrapped. One extra turn reverses v in this embedding, including corners straddling the seam.
  const mesh = hexMesh({ id: 'mobius', surface: 'mobius', doubleSided: true }, centers, flatHexagon, (u, v) => {
    const theta = tau * u / period, width = halfWidth * v / (2 * root3)
    const radial = radius + width * Math.cos(theta / 2)
    return { x: radial * Math.cos(theta), y: width * Math.sin(theta / 2), z: radial * Math.sin(theta) }
  })
  return checkedEmbedding(developHexMesh(mesh, centers, flatHexagon, (u, v) => [u, v], period, radius))
}

interface TopologyPreset {
  label: string
  formula: [string, string]
  subtitle: string
  eulerNote: string
  mines: Record<Difficulty, number>
  opening: number
  create: () => TopologyMesh
}

function atlasPreset(id: PresetId, faces: number, opening: number, eulerNote: string, create: () => TopologyMesh): TopologyPreset {
  const entry = ATLAS_CATALOG.find(e => e.id === id)!
  return {
    label: entry.name + ' (' + faces + '环)', formula: [entry.formulaSymbol, entry.formulaSub],
    subtitle: entry.name, eulerNote, opening, create,
    mines: { light: Math.round(faces * 0.12), standard: Math.round(faces * 0.18), hard: Math.round(faces * 0.23) },
  }
}

export const topologyPresets = {
  graphene: {
    label: '石墨烯 (61环)', formula: ['C', '150'], subtitle: '石墨烯纳米片', eulerNote: '有界平面',
    mines: { light: 8, standard: 12, hard: 16 }, opening: 30, create: graphene,
  },
  nanotube: {
    label: '碳纳米管 (84环)', formula: ['CNT', '(12,0)'], subtitle: '锯齿型碳纳米管', eulerNote: '双端开口圆柱',
    mines: nanotubeMines(84), opening: 38, create: createPresetNanotube,
  },
  c60: {
    label: 'C60 富勒烯 (32环)', formula: ['C', '60'], subtitle: '截角二十面体', eulerNote: '闭合球面',
    mines: { light: 4, standard: 6, hard: 8 }, opening: 27, create: () => generateFullerene(1),
  },
  c240: {
    label: 'C240 富勒烯 (122环)', formula: ['C', '240'], subtitle: '二阶细分截角碳笼', eulerNote: '闭合球面',
    mines: { light: 15, standard: 22, hard: 30 }, opening: 17, create: () => generateFullerene(2),
  },
  mobius: {
    label: '莫比乌斯带 (84环)', formula: ['C', '216'], subtitle: '莫比乌斯石墨烯带', eulerNote: '单侧曲面',
    mines: { light: 10, standard: 15, hard: 20 }, opening: 65, create: mobius,
  },
  c20: atlasPreset('c20', 12, 2, '正十二面体', () => dualFullerene(1)),
  c80: atlasPreset('c80', 42, 17, '闭合球面', () => dualFullerene(2)),
  c180: atlasPreset('c180', 92, 36, '闭合球面', () => dualFullerene(3)),
  c320: atlasPreset('c320', 162, 59, '闭合球面', () => dualFullerene(4)),
  c70: atlasPreset('c70', 37, 23, '五重对称闭合笼', rugbyFullerene),
  c48: atlasPreset('c48', 26, 22, '闭合球面', truncatedCuboctahedron),
  nanocone: atlasPreset('nanocone', 51, 0, '单边界锥面', nanocone),
  biphenylene: atlasPreset('biphenylene', 65, 34, '有界平面', biphenylene),
  saddle: atlasPreset('saddle', 29, 0, '双曲圆盘', heptagonalSaddle),
  torus: atlasPreset('torus', 112, 100, '双周期闭合曲面', carbonTorus),
} satisfies Record<PresetId, TopologyPreset>

export function atlasSpecimen(id: AtlasId) {
  if (id === 'endless-graphene') return graphenePatch(1)
  if (id === 'endless-cnt') return new EndlessCnt(0).mesh
  return topologyPresets[id].create()
}

export function conwayBoardParameters(mesh: TopologyMesh, recipe: string) {
  const { faces } = mesh
  // Even the largest ring must leave enough room outside its protected first-click halo.
  const capacity = faces.length - 1 - Math.max(...faces.map(face => face.neighbors.length))
  const minesAt = (density: number) => Math.min(capacity, Math.max(1, Math.round(faces.length * density)))
  const front = (p: typeof faces[number]['center']) => 1.30 * p.x + 0.68 * p.y + 2.55 * p.z
  const opening = faces.reduce((best, next) => front(best.center) > front(next.center) ? best : next).id
  return {
    formula: ['C', String(mesh.atoms.length)], subtitle: '康威碳笼 · ' + recipe, eulerNote: '闭合球面',
    opening, mines: { light: minesAt(.12), standard: minesAt(.18), hard: minesAt(.23) },
  }
}
