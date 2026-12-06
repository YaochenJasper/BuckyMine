import { CONWAY_CLASSICS, previewConwayRecipe, randomConwayRecipe } from '../core/conway'
import type { TopologyMesh } from '../core/fullerene'
import { ringCensus } from '../core/ringMesh'
import { drawSpecimen } from './atlasGallery'

const seeds = { T: '四面体', C: '立方体', O: '八面体', D: '十二面体', I: '二十面体' }
const operators = { t: '截角', c: '倒棱', d: '对偶', k: '锥化', a: '截半' }

export function showRingCensus(container: HTMLElement, mesh: TopologyMesh) {
  container.replaceChildren(...ringCensus(mesh).map(([size, count]) => {
    const item = document.createElement('span')
    item.dataset.size = String(size)
    item.textContent = size + ' 元 ×' + count
    return item
  }))
}

export class ConwayStudio {
  private recipe = ''
  private preview?: ReturnType<typeof previewConwayRecipe>
  private readonly status: HTMLElement
  private readonly load: HTMLButtonElement

  constructor(private readonly panel: HTMLElement, onLoad: (recipe: string, mesh: TopologyMesh) => void) {
    this.status = this.element('recipe-status')
    this.load = this.element('recipe-load')
    const choices = (group: string, entries: Record<string, string>, apply: (symbol: string) => void) => {
      for (const [symbol, name] of Object.entries(entries)) {
        const button = document.createElement('button'), label = document.createElement('small')
        button.dataset.symbol = symbol
        label.textContent = name
        button.append(symbol, label)
        button.addEventListener('click', () => apply(symbol))
        this.element(group).append(button)
      }
    }
    choices('recipe-seeds', seeds, symbol => this.select(this.recipe.slice(0, -1) + symbol))
    choices('recipe-operators', operators, symbol => this.select(symbol + this.recipe))
    for (const recipe of CONWAY_CLASSICS) {
      const button = document.createElement('button')
      button.dataset.recipe = recipe
      button.textContent = recipe
      if (recipe === 'tO') {
        const label = document.createElement('small')
        label.textContent = '开尔文泡'
        button.append(label)
      }
      button.addEventListener('click', () => this.select(recipe))
      this.element('recipe-classics').append(button)
    }
    this.element('recipe-undo').addEventListener('click', () => this.select(this.recipe.slice(1)))
    this.element('recipe-clear').addEventListener('click', () => this.select(this.recipe.slice(-1)))
    this.element('recipe-random').addEventListener('click', () => this.select(randomConwayRecipe(Math.random)))
    this.load.addEventListener('click', () => {
      if (this.preview?.playable) onLoad(this.recipe, this.preview.mesh)
    })
  }

  private element<T extends HTMLElement = HTMLElement>(id: string): T {
    return this.panel.querySelector<T>('#' + id)!
  }

  select(recipe: string) {
    try {
      this.preview = previewConwayRecipe(recipe)
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      this.status.textContent = recipe + ' · ' + reason + ' 当前配方保留为 ' + this.recipe + '。'
      this.status.dataset.error = 'true'
      this.load.firstChild!.textContent = '载入 ' + this.recipe + ' 开局 '
      return
    }
    this.recipe = recipe
    const { mesh, playable } = this.preview
    this.status.dataset.error = 'false'
    this.status.textContent = playable ? '三维自交 0 · 可开局' : '开局需要 8–200 环，请继续追加算子。'
    this.element('recipe-code').textContent = recipe
    this.element('recipe-formula').textContent = 'C' + mesh.atoms.length
    this.load.disabled = !playable
    this.load.firstChild!.textContent = '载入开局 '
    this.element<HTMLButtonElement>('recipe-undo').disabled = recipe.length === 1
    this.element<HTMLButtonElement>('recipe-clear').disabled = recipe.length === 1
    for (const button of this.panel.querySelectorAll<HTMLButtonElement>('#recipe-seeds button')) {
      button.setAttribute('aria-pressed', String(button.dataset.symbol === recipe.slice(-1)))
    }
    for (const button of this.panel.querySelectorAll<HTMLButtonElement>('[data-recipe]')) {
      button.setAttribute('aria-pressed', String(button.dataset.recipe === recipe))
    }
    const counts = { V: mesh.atoms.length, E: mesh.edges.length, F: mesh.faces.length, χ: mesh.meta.eulerChi }
    this.element('recipe-counts').replaceChildren(...Object.entries(counts).map(([name, value]) => {
      const stat = document.createElement('div'), term = document.createElement('dt'), data = document.createElement('dd')
      term.textContent = name
      data.textContent = String(value)
      stat.append(term, data)
      return stat
    }))
    showRingCensus(this.element('recipe-rings'), mesh)
    drawSpecimen(this.element<HTMLCanvasElement>('recipe-portrait'), mesh, 270)
  }
}
