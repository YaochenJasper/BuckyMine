import { CanvasTexture, SpriteMaterial, SRGBColorSpace } from 'three'
import type { CellView } from '../core/game'

const digits = ['', '#dce8f5', '#5eead4', '#f5b841', '#fb7185', '#ff4757', '#c084fc', '#8fb8ff', '#f4df9b',
  '#a7dfb3', '#e6a0e3', '#9cdbec', '#efb99d']

export function glyphFor(cell: CellView) {
  if (cell.state === 'revealed') return cell.clue ? String(cell.clue) : ''
  return cell.state === 'hidden' ? '' : cell.state
}

function etchNumber(ctx: CanvasRenderingContext2D, glyph: string, color: string) {
  ctx.font = '600 ' + (glyph.length > 1 ? 164 : 204) + 'px "Helvetica Neue", Arial, sans-serif'
  ctx.textAlign = 'center'
  const metrics = ctx.measureText(glyph)
  const baseline = 128 + (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2
  ctx.fillStyle = color
  ctx.fillText(glyph, 128, baseline)
}

function etchSymbol(ctx: CanvasRenderingContext2D, glyph: string) {
  const flag = glyph === 'flagged' || glyph === 'wrongFlag'
  ctx.lineJoin = 'round'
  ctx.lineWidth = 9
  ctx.strokeStyle = ctx.fillStyle = flag ? '#ff5a36' : '#ff4757'
  if (flag) {
    ctx.fill(new Path2D('M84 51 L193 74 L159 97 L182 119 L84 102 Z'))
    ctx.stroke(new Path2D('M84 49 V199 M63 199 H108'))
  } else {
    ctx.stroke(new Path2D('M128 70 L186 128 L128 186 L70 128 Z M128 40 V60 M128 196 V216 M40 128 H60 M196 128 H216'))
    if (glyph === 'exploded') {
      ctx.stroke(new Path2D('M67 67 L82 82 M174 174 L189 189 M189 67 L174 82 M82 174 L67 189'))
    }
    ctx.fillStyle = glyph === 'exploded' ? '#fbe3df' : '#ff4757'
    ctx.fill(new Path2D('M128 100 L156 128 L128 156 L100 128 Z'))
  }
  if (glyph === 'wrongFlag' || glyph === 'flaggedMine') {
    const annotation = new Path2D(glyph === 'wrongFlag' ? 'M60 192 L195 57' : 'M89 126 L117 153 L166 99')
    ctx.strokeStyle = '#17191e'
    ctx.lineWidth = 18
    ctx.stroke(annotation)
    ctx.strokeStyle = glyph === 'wrongFlag' ? '#ff4757' : '#eef2f7'
    ctx.lineWidth = 9
    ctx.stroke(annotation)
  }
}

export class LabelAtlas {
  readonly blank = new SpriteMaterial()
  private readonly cache = new Map<string, SpriteMaterial>()

  material(glyph: string) {
    const existing = this.cache.get(glyph)
    if (existing) return existing
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 256
    const ctx = canvas.getContext('2d')!
    const color = digits[Number(glyph)]
    if (color) etchNumber(ctx, glyph, color)
    else etchSymbol(ctx, glyph)
    const texture = new CanvasTexture(canvas)
    texture.colorSpace = SRGBColorSpace
    const material = new SpriteMaterial({ map: texture, depthTest: true, depthWrite: false, toneMapped: false })
    this.cache.set(glyph, material)
    return material
  }

  dispose() {
    this.blank.dispose()
    for (const material of this.cache.values()) {
      material.map?.dispose()
      material.dispose()
    }
  }
}
