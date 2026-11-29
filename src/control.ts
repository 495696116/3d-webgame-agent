import { DT, type Input } from './core/model'
export class Keyboard {
  keys = new Set<string>()
  edges: { time: number; down: boolean }[] = []
  jump = false
  attack = false
  active = false
  constructor() {
    const handle = (e: KeyboardEvent) => {
      if (
        !this.active ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        (e.target instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName))
      )
        return
      if (
        ![
          'KeyW',
          'KeyA',
          'KeyS',
          'KeyD',
          'ArrowLeft',
          'ArrowRight',
          'ArrowUp',
          'ArrowDown',
          'Space',
          'KeyJ',
          'KeyK',
        ].includes(e.code)
      )
        return
      e.preventDefault()
      const down = e.type === 'keydown'
      if (e.repeat || down === this.keys.has(e.code)) return
      if (down) this.keys.add(e.code)
      else this.keys.delete(e.code)
      if (e.code === 'KeyK') this.edges.push({ time: performance.now(), down })
      if (e.code === 'Space' && down) this.jump = true
      if (e.code === 'KeyJ' && down) this.attack = true
    }
    window.addEventListener('keydown', handle)
    window.addEventListener('keyup', handle)
    window.addEventListener('blur', () => {
      const release = this.keys.has('KeyK')
      this.reset()
      if (release) this.edges.push({ time: performance.now(), down: false })
    })
  }
  reset() {
    this.keys.clear()
    this.edges = []
    this.jump = false
    this.attack = false
  }
  input(end: number): Input {
    const held = (...codes: string[]) => Number(codes.some((c) => this.keys.has(c)))
    const ready = this.edges.filter((e) => e.time <= end)
    this.edges = this.edges.filter((e) => e.time > end)
    const out = {
      x: held('KeyD', 'ArrowRight') - held('KeyA', 'ArrowLeft'),
      z: held('KeyS', 'ArrowDown') - held('KeyW', 'ArrowUp'),
      jump: this.jump,
      attack: this.attack || !!held('KeyJ'),
      edges: ready.map((e) => ({ down: e.down, ms: Math.max(0, Math.min(DT, e.time - (end - DT))) })),
    }
    this.jump = false
    this.attack = false
    return out
  }
}
