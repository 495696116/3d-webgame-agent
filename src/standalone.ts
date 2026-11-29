import { Game } from './core/engine'
import { DT, type Rules, type SceneSpec } from './core/model'
import { World } from './render/world'
import { Keyboard } from './control'
function startGeneratedLevel(scene: SceneSpec, rules: Rules) {
  const game = new Game(scene, rules),
    keyboard = new Keyboard()
  Object.assign(window, { __GAME_DEBUG__: game })
  const canvas = document.querySelector('canvas')!,
    status = document.querySelector('#status')!
  try {
    const world = new World(canvas, scene)
    world.bind(game)
    keyboard.active = true
    document.querySelector('button')!.onclick = () => {
      game.reset()
      keyboard.reset()
      canvas.focus()
    }
    let last = performance.now(),
      acc = 0
    function render(now: number) {
      acc += Math.min(now - last, 120)
      last = now
      while (acc >= DT) {
        game.step(DT, keyboard.input(now - acc + DT))
        acc -= DT
      }
      const s = game.getState()
      world.render(s, game.rules)
      status.textContent = s.won
        ? '通关 · 已抵达山门'
        : s.hp <= 0
          ? '试炼结束 · 可重新开始'
          : `HP ${s.hp}   ·   弹反 ${s.parries}   ·   钥匙 ${s.keyMask.toString(2).replace(/0/g, '').length}/${scene.mechanisms?.keys.length || 0}  ·   傀儡 ${s.enemyHp > 0 ? '存活' : '已清场'}`
      requestAnimationFrame(render)
    }
    requestAnimationFrame(render)
  } catch (e) {
    status.textContent = 'WebGL 2 初始化失败 · ' + (e as Error).message
  }
}
Object.assign(window, { startGeneratedLevel })
