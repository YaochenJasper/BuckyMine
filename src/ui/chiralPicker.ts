import { legalChiralVectors, type ChiralVector } from '../core/nanotube'
import './chiralPicker.css'

type Site = { vector: ChiralVector; element: SVGGElement }

const presets = [
  { n: 12, m: 0, label: '锯齿' },
  { n: 7, m: 7, label: '扶手椅' },
  { n: 9, m: 4, label: '手性半导体' },
  { n: 10, m: 4, label: '手性金属' },
] as const

const origin = { x: 15, y: 25 }
const pitch = 20
const half = pitch / 2
const side = pitch / Math.sqrt(3)
const inner = 7.5 * pitch, outer = 14.5 * pitch
let nextPickerId = 0

function position({ n, m }: ChiralVector) {
  return { x: origin.x + pitch * (n + m / 2), y: origin.y + pitch * Math.sqrt(3) / 2 * m }
}

function arc(radius: number) {
  const x = origin.x + Math.sqrt(3) / 2 * radius, y = origin.y + radius / 2
  return `M${origin.x + radius},${origin.y} A${radius},${radius} 0 0 1 ${x},${y}`
}

const shortType = (v: ChiralVector) => v.type.split(' ')[0]
const coordinates = (v: { n: number; m: number }) => `(${v.n}, ${v.m})`
const angle = (v: ChiralVector) => `${v.thetaDeg.toFixed(1)}°`

function lattice(id: number) {
  const pattern = `chiral-honeycomb-${id}`
  // Three carbon bonds meet at each vertex. The hit regions are inset hexagons
  // around their Bravais-lattice centers and never cover a neighboring site.
  const honeycomb = `M${half},0 V${side / 2} L0,${side} V${2 * side}
    L${half},${2.5 * side} V${3 * side} M${pitch},${2 * side} V${side}
    L${half},${side / 2} M${half},${2.5 * side} L${pitch},${2 * side}`
  const hit = `M0,${-side} L${half},${-side / 2} V${side / 2} L0,${side}
    L${-half},${side / 2} V${-side / 2} Z`
  const sites = legalChiralVectors.map(v => {
    const { x, y } = position(v)
    return `<g class="chiral-site" role="button" tabindex="-1" aria-pressed="false"
        aria-label="${coordinates(v)} ${shortType(v)}，${v.electronic}，手性角 ${angle(v)}"
        data-n="${v.n}" data-m="${v.m}" data-metal="${v.electronic === '金属性'}" transform="translate(${x} ${y})">
      <path class="chiral-hit" d="${hit}" transform="scale(.98)"/>
      <circle class="chiral-halo" r="6.5"/><circle class="chiral-dot" r="2.9"/>
    </g>`
  }).join('')
  return `<svg class="chiral-map" viewBox="0 0 320 182" role="group"
      aria-label="石墨烯手性向量格点，使用方向键预览，按回车或空格选定">
    <defs><pattern id="${pattern}" patternUnits="userSpaceOnUse" x="${origin.x}" y="${origin.y}"
      width="${pitch}" height="${3 * side}" viewBox="0 0 ${pitch} ${3 * side}">
      <path class="chiral-bonds" d="${honeycomb}"/></pattern></defs>
    <g aria-hidden="true" pointer-events="none">
      <path d="${arc(outer)} L${origin.x},${origin.y} Z" fill="url(#${pattern})"/>
      <path class="chiral-limits" d="${arc(inner)} ${arc(outer)}"/>
      <path class="chiral-axes" d="M${origin.x + outer},${origin.y} H${origin.x}
        L${origin.x + outer * Math.sqrt(3) / 2},${origin.y + outer / 2}"/>
      <text class="chiral-axis-label" x="15" y="12">Zigzag (m=0)</text>
      <text class="chiral-axis-label" transform="translate(32 52) rotate(30)">Armchair (n=m) · 30°</text>
      <path class="chiral-vector"/>
      <text class="chiral-vector-label">C<tspan dy="2.2" font-size="8">h</tspan></text>
      <circle class="chiral-origin" cx="${origin.x}" cy="${origin.y}" r="2.4"/>
      <text class="chiral-origin-label" x="5" y="38">O</text>
    </g>
    ${sites}
  </svg>`
}

export class ChiralPicker {
  private readonly sites: Site[]
  private readonly buttons: HTMLButtonElement[]
  private readonly arrow: SVGPathElement
  private readonly arrowLabel: SVGTextElement
  private readonly readout: HTMLElement
  private selected!: ChiralVector
  private focused?: ChiralVector
  private hovered?: ChiralVector
  private tabSite?: SVGGElement

  constructor(host: HTMLElement, private readonly onSelect: (n: number, m: number) => void) {
    host.classList.add('chiral-picker')
    host.innerHTML = `<header class="chiral-heading">
        <h3>手性向量</h3>
        <div class="chiral-legend"><span>金属性</span><span>半导体性</span></div>
      </header>
      ${lattice(++nextPickerId)}
      <p class="chiral-readout" data-chiral-preview><strong></strong><span></span><span></span></p>
      <div class="chiral-presets" role="group" aria-label="经典手性预设">
        ${presets.map(p => `<button type="button" data-n="${p.n}" data-m="${p.m}"
          aria-label="(${p.n},${p.m}) ${p.label}"><span>(${p.n},${p.m})</span> ${p.label}</button>`).join('')}
      </div>`
    this.arrow = host.querySelector('.chiral-vector')!
    this.arrowLabel = host.querySelector('.chiral-vector-label')!
    this.readout = host.querySelector('.chiral-readout')!
    const elements = host.querySelectorAll<SVGGElement>('.chiral-site')
    this.sites = legalChiralVectors.map((vector, i) => ({ vector, element: elements[i] }))
    this.buttons = [...host.querySelectorAll<HTMLButtonElement>('.chiral-presets button')]
    for (const { vector, element } of this.sites) {
      this.bind(element, vector)
      element.addEventListener('focus', () => this.setTabSite(element))
      element.addEventListener('keydown', event => this.keydown(event, vector))
    }
    for (const button of this.buttons) {
      const { n, m } = button.dataset
      const preset = this.sites.find(({ vector }) => vector.n === Number(n) && vector.m === Number(m))!
      this.bind(button, preset.vector)
    }
    this.setSelection(12, 0)
  }

  setSelection(n: number, m: number) {
    const site = this.sites.find(({ vector: v }) => v.n === n && v.m === m)
    if (!site) return
    const v = site.vector
    this.selected = v
    for (const { element, vector } of this.sites) element.setAttribute('aria-pressed', String(vector === v))
    for (const button of this.buttons) {
      button.setAttribute('aria-pressed', String(Number(button.dataset.n) === n && Number(button.dataset.m) === m))
    }
    this.setTabSite(site.element)
    const { x, y } = position(v), tip = pitch * v.circumference - 6.5
    this.arrow.setAttribute('transform', `translate(${origin.x} ${origin.y}) rotate(${v.thetaDeg})`)
    this.arrow.setAttribute('d', `M0 0 H${tip} m-4 -2 l4 2 -4 2`)
    this.arrowLabel.setAttribute('x', String(origin.x + .37 * (x - origin.x)))
    this.arrowLabel.setAttribute('y', String(origin.y + .37 * (y - origin.y) + (v.thetaDeg < 12 ? 13 : -5)))
    this.preview(v)
  }

  private bind(element: SVGGElement | HTMLButtonElement, v: ChiralVector) {
    element.addEventListener('pointerenter', () => { this.hovered = v; this.preview(v) })
    element.addEventListener('pointerleave', () => { this.hovered = undefined; this.preview(this.focused ?? this.selected) })
    element.addEventListener('focus', () => { this.focused = v; this.preview(v) })
    element.addEventListener('blur', () => { this.focused = undefined; this.preview(this.hovered ?? this.selected) })
    element.addEventListener('click', () => this.choose(v))
  }

  private preview(v: ChiralVector) {
    const [coordinate, type, theta] = this.readout.children
    coordinate.textContent = coordinates(v)
    type.textContent = `${shortType(v)} · ${v.electronic}`
    theta.textContent = `θ ${angle(v)}`
  }

  private choose(v: ChiralVector) {
    this.setSelection(v.n, v.m)
    this.onSelect(v.n, v.m)
  }

  private setTabSite(element: SVGGElement) {
    this.tabSite?.setAttribute('tabindex', '-1')
    element.setAttribute('tabindex', '0')
    this.tabSite = element
  }

  private keydown(event: KeyboardEvent, v: ChiralVector) {
    const { key } = event
    if (key === 'Enter' || key === ' ') {
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) this.choose(v)
      return
    }
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) return
    event.preventDefault()
    event.stopPropagation()
    const m = v.m + (key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0)
    const row = this.sites.filter(({ vector }) => vector.m === m)
    let next: Site | undefined
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      next = row.find(({ vector }) => vector.n === v.n + (key === 'ArrowLeft' ? -1 : 1))
    } else if (row.length) {
      const target = key === 'Home' ? 0 : key === 'End' ? outer / pitch : v.n
      next = row.reduce((a, b) => Math.abs(a.vector.n - target) <= Math.abs(b.vector.n - target) ? a : b)
    }
    next?.element.focus()
  }
}
