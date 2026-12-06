type Cue = 'reveal' | 'ripple' | 'flag' | 'hint' | 'win' | 'loss'

export class BoardAudio {
  enabled = true
  private context?: AudioContext
  private output?: GainNode
  private readonly listeners = new AbortController()

  constructor() {
    const options = { capture: true, signal: this.listeners.signal }
    for (const event of ['pointerdown', 'pointerup', 'keydown', 'click']) window.addEventListener(event, this.unlock, options)
  }

  private unlock = () => {
    if (!this.enabled) return
    try {
      if (!this.context) {
        const Audio = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (!Audio) return
        this.context = new Audio({ latencyHint: 'interactive' })
        this.output = this.context.createGain()
        this.output.connect(this.context.destination)
      }
      if (this.context.state !== 'running') void this.context.resume().catch(() => {})
    } catch {
      // A device or audio backend may be unavailable. The board remains interactive.
    }
  }

  toggle() {
    this.enabled = !this.enabled
    if (this.enabled) this.unlock()
    if (this.context && this.output) this.output.gain.setTargetAtTime(this.enabled ? 1 : 0, this.context.currentTime, 0.006)
    return this.enabled
  }

  play(cue: Cue) {
    const ctx = this.context, output = this.output
    if (!this.enabled || !ctx || !output || ctx.state !== 'running') return
    const now = ctx.currentTime
    const tone = (hz: number, duration: number, volume: number, delay = 0, type: OscillatorType = 'sine', endHz = hz) => {
      const osc = ctx.createOscillator(), gain = ctx.createGain()
      const start = now + delay, end = start + duration
      osc.type = type
      osc.frequency.setValueAtTime(hz, start)
      osc.frequency.exponentialRampToValueAtTime(endHz, end)
      gain.gain.setValueAtTime(0.0001, start)
      gain.gain.exponentialRampToValueAtTime(volume, start + 0.007)
      gain.gain.exponentialRampToValueAtTime(0.0001, end)
      osc.connect(gain).connect(output)
      osc.onended = () => { osc.disconnect(); gain.disconnect() }
      osc.start(start)
      osc.stop(end)
    }
    switch (cue) {
      case 'reveal': tone(760, 0.065, 0.047, 0, 'sine', 510); break
      case 'ripple': [440, 580, 740, 930].forEach((hz, i) => tone(hz, 0.11, 0.05 / (1 + i * 0.3), i * 0.039)); break
      case 'flag': tone(350, 0.065, 0.047, 0, 'triangle', 235); break
      case 'hint':
        tone(880, 0.105, 0.032)
        tone(1175, 0.12, 0.025, 0.062)
        break
      case 'win': [392, 494, 587, 784].forEach((hz, i) => tone(hz, 0.39, 0.044, i * 0.048)); break
      case 'loss':
        tone(118, 0.36, 0.12, 0, 'sine', 43)
        tone(175, 0.11, 0.045, 0, 'triangle', 62)
        break
    }
  }

  dispose() {
    this.listeners.abort()
    if (this.context) void this.context.close().catch(() => {})
  }
}
