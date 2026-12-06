import { topologyPresets, type ModelId } from './topologies'

/** Draw without replacement. The next tour also starts on a different family. */
export class RandomAtlasTour {
  private remaining: ModelId[] = []
  private last: ModelId | undefined

  constructor(private readonly random = Math.random) {}

  draw(current: string): ModelId {
    if (!this.remaining.length) this.remaining = [...Object.keys(topologyPresets), 'conway'] as ModelId[]
    const alternatives = this.remaining.filter(id => id !== current && id !== this.last)
    const choices = alternatives.length ? alternatives : this.remaining
    const id = choices[Math.floor(this.random() * choices.length)]
    this.remaining.splice(this.remaining.indexOf(id), 1)
    this.last = id
    return id
  }
}
