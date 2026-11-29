import './ui/style.css'
import { template, esc } from './ui/template'
import { icon } from './ui/icons'
import { Game, initial } from './core/engine'
import { DT, original, presets, sample, type Replay, type SceneId, type SceneSpec } from './core/model'
import {
  darkLimit,
  probe,
  sceneFile,
  visualCases,
  visualSummary,
  type Capture,
  type Physics,
  type Pixels,
} from './core/probes'
import { type Patch } from './core/repair'
import { emitProgram } from './core/project'
import { parseRules } from './core/rule-ast'
import { parseReplay } from './core/contract'
import { World, cameraNames } from './render/world'
import { Keyboard } from './control'

document.querySelector('#app')!.innerHTML = template
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const btn = (id: string) => el<HTMLButtonElement>(id)
const modal = el<HTMLDialogElement>('modal'),
  select = el<HTMLSelectElement>('scene-select'),
  scrub = el<HTMLInputElement>('scrub')
type Mode = 'buggy' | 'healed' | 'compare'
type StageEvent = { seq: number; stage: number; message: string; ms: number }
type Verification = {
  passed: boolean
  traces: { caseId: string; buggy: string; healed: string; deterministic: boolean }[]
  open: { code: string }[]
  events: StageEvent[]
}
interface Report {
  scene: SceneId
  seed: number
  gpu: string
  creator: string
  before: Physics
  after: Physics
  beforePixels: ReturnType<typeof visualSummary>
  afterPixels: ReturnType<typeof visualSummary>
  beforeCameras: Pixels[]
  afterCameras: Pixels[]
  patch: Patch
  verification: Verification
  review: { source: string; note: string }
}
declare global {
  interface Window {
    __GAME_DEBUG__: Game
    __WORKBENCH__: {
      run: () => Promise<Report>
      load: (id: SceneId) => Promise<void>
      generate: (prompt: string) => Promise<Report>
      report: () => Report | undefined
      replay: () => Replay | undefined
      seek: (i: number) => void
      gpu: () => string
      ready: () => boolean
    }
  }
}
let scene = sample('ridge'),
  bug = new Game(scene, original(scene)),
  healed: Game | undefined,
  world: World
let before: Physics | undefined,
  after: Physics | undefined,
  images: Capture[] = [],
  fixedImages: Capture[] = [],
  cases: Replay[] = []
let imported: Replay | undefined
let patch: Patch | undefined,
  report: Report | undefined,
  events: StageEvent[] = [],
  review = { source: '', note: '' },
  creator = 'Deterministic Engine'
let mode: Mode = 'buggy',
  manual = false,
  playing = false,
  busy = false,
  preparing = true,
  caseIndex = 0,
  cursor = 0,
  camera = 0
let tab = 'metrics',
  lastEvent = '',
  selectedRevision = 0,
  runTask: Promise<Report> | null = null
let source: EventSource | undefined,
  timer: ReturnType<typeof setTimeout> | undefined,
  phase = -1,
  lastFPS = 'WebGL 2'
const keys = new Keyboard()
const stageInfo = [
  ['box', 'Creator', '装载工程、随机种子与规则契约'],
  ['scan', 'Playtest Probe', '网格可达性、短按脉冲与骨骼握点'],
  ['camera', 'Blind Visual Critic', '六机位抓帧、亮度直方图与视觉盲审'],
  ['wrench', 'Self-Heal & Regression', '生成规则补丁，重放原始动作并复测'],
]
const english: Record<SceneId, string> = {
  ridge: 'BROKEN BLADE RIDGE',
  bridge: 'FROSTBRIDGE TRIAL',
  forge: 'PROCEDURAL TRIAL',
}
const ids: Record<SceneId, string> = { ridge: '01', bridge: '02', forge: '03' }
const current = () => (mode === 'healed' && healed ? healed : bug)
Object.defineProperty(window, '__GAME_DEBUG__', { get: current, configurable: true })
async function api<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(
    path,
    body === undefined
      ? {}
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
  )
  const data = await res.json()
  if (!res.ok) throw Error(data.error || `HTTP ${res.status}`)
  return data
}
const paint = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
function notify(message: string) {
  const t = el('toast')
  t.textContent = message
  t.hidden = false
  clearTimeout(timer)
  timer = setTimeout(() => (t.hidden = true), 3700)
}
function timeline() {
  const stages = el('stages')
  stages.innerHTML = stageInfo
    .map(([img, name, desc], i) => {
      const done = events.some((e) => e.stage === i) && (i < 3 || !!report),
        active = !done && phase === i
      const state = done
          ? i === 3 && !report?.verification.passed
            ? 'failed'
            : 'done'
          : active
            ? 'active'
            : '',
        status = done ? (i === 3 && !report?.verification.passed ? 'FAIL' : 'DONE') : active ? 'RUN' : 'READY'
      const observed = events.filter((e) => e.stage === i).at(-1)
      return `<div class="stage ${state}"><div class="stage-icon">${icon(img, 15)}</div><div><div class="stage-name"><span>0${i + 1}</span><strong>${name}</strong></div><div class="stage-desc" title="${esc(i === 2 && review.note ? review.note : desc)}">${esc(observed?.message || desc)}</div></div><small>${status}</small></div>`
    })
    .join('')
  el('stage-counter').textContent =
    `${new Set(events.filter((e) => e.stage !== 3 || !!report).map((e) => e.stage)).size} / 4`
  el('event-line').textContent =
    lastEvent || (before ? `基线已采集 · ${cases.length} 个可重放缺陷` : '正在装载场景契约')
}
function renderFrames() {
  const shots = mode === 'healed' && fixedImages.length ? fixedImages : images
  el('strip').innerHTML = shots
    .map((f, i) => {
      const fail = f.clipped > 0 || f.mean < darkLimit
      const rate = ((f.clipped / (f.width * f.height)) * 100).toFixed(2)
      return `<button class="camera-card ${camera === i ? 'active' : ''}" data-camera="${i}" aria-label="机位 ${i + 1} ${cameraNames[i]}" title="${cameraNames[i]} · 过曝 ${f.clipped} px（${rate}%）· 对比度 P90−P10 ${f.contrast} · 亮度 ${f.mean.toFixed(1)} · Tick ${f.tick}"><div class="cam-image"><img alt="${cameraNames[i]}实机画面" src="${f.image}"><b>C0${i + 1}</b><i class="${fail ? 'fail' : ''}"></i></div><div class="cam-text"><strong>${cameraNames[i]}</strong><small class="${fail ? 'fail' : ''}">${rate}% · Δ${f.contrast}</small></div></button>`
    })
    .join('')
}
function metricTable() {
  if (!before) return '<p class="empty">正在扫描可达网格并读取像素。</p>'
  const a = after,
    v = visualSummary(images),
    h = visualSummary(fixedImages)
  const rows: { label: string; before: string; after?: string; fail: boolean; badAfter: boolean }[] = [
    {
      label: '八向卡死点',
      before: before.stuck.length + ' 点',
      after: a && a.stuck.length + ' 点',
      fail: !!before.stuck.length,
      badAfter: !!a?.stuck.length,
    },
    {
      label: '高光溢出',
      before: v.clipped + ' px',
      after: a && h.clipped + ' px',
      fail: v.clipped > 0,
      badAfter: h.clipped > 0,
    },
    {
      label: '8 ms 弹反短按',
      before: before.triggered + ' / ' + before.pulses,
      after: a && a.triggered + ' / ' + a.pulses,
      fail: before.triggered < before.pulses,
      badAfter: !!a && a.triggered < a.pulses,
    },
    {
      label: '腕部握点偏差',
      before: (before.grip * 100).toFixed(1) + ' cm',
      after: a && (a.grip * 100).toFixed(1) + ' cm',
      fail: before.grip > 0.08,
      badAfter: !!a && a.grip > 0.08,
    },
  ]
  if (scene.id === 'bridge') rows.unshift(...rows.splice(2, 2))
  if (scene.id === 'forge')
    rows.unshift(
      {
        label: '出生首帧伤害',
        before: before.spawnDamage + ' HP',
        after: a && a.spawnDamage + ' HP',
        fail: !!before.spawnDamage,
        badAfter: !!a?.spawnDamage,
      },
      {
        label: '六机位平均亮度',
        before: v.mean.toFixed(1),
        after: a && h.mean.toFixed(1),
        fail: v.mean < darkLimit,
        badAfter: h.mean < darkLimit,
      },
    )
  return `<table class="measure"><thead><tr><th>测量项</th><th>修前实测</th><th>修后复测</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${r.label}</td><td class="${r.fail ? 'bad' : ''}">${r.before}</td><td class="${a ? (r.badAfter ? 'bad' : 'good') : 'waiting'}">${r.after ?? '—'}</td></tr>`).join('')}</tbody></table>`
}
function inspector() {
  for (const k of ['metrics', 'diff', 'cases'])
    btn(k + '-tab').setAttribute('aria-selected', String(tab === k))
  if (tab === 'metrics') {
    el('inspector-content').innerHTML = metricTable()
    return
  }
  if (tab === 'diff') {
    const changes = patch?.edits
      .map(
        (e) =>
          `<div class="diff-row del">− ${esc(e.key)}: ${esc(JSON.stringify(e.from))}</div><div class="diff-row add">+ ${esc(e.key)}: ${esc(JSON.stringify(e.to))}</div>`,
      )
      .join('')
    el('inspector-content').innerHTML =
      `<div class="diff-file">${icon('file', 13)} ${sceneFile(scene)}</div>${changes || '<p class="empty">运行闭环后，这里会显示已热应用的规则修改。</p>'}`
    return
  }
  el('inspector-content').innerHTML =
    cases
      .map(
        (c, i) =>
          `<button class="case-row ${i === caseIndex ? 'active' : ''}" data-case="${i}" title="${esc(c.detectedDefect.evidence)}"><strong>${i === caseIndex ? '▸ ' : ''}${esc(c.caseId)}</strong><small>${c.detectedDefect.severity} · ${c.actions.length} T</small></button>`,
      )
      .join('') +
    `<button id="import-replay" class="secondary" ${busy || preparing ? 'disabled' : ''}>${icon('folder', 12)}载入重放 JSON</button><input type="file" accept=".json,application/json" id="replay-file" hidden>`
  btn('import-replay').onclick = () => el('replay-file').click()
  el<HTMLInputElement>('replay-file').onchange = async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0]
    if (!file) return
    try {
      if (file.size > 3_000_000) throw Error('重放包超过 3 MB')
      const pack = parseReplay(await file.text(), scene)
      if (JSON.stringify(scene) !== JSON.stringify(pack.scene)) await loadScene(pack.scene)
      imported = pack
      cases = [pack, ...cases.filter((item) => item.caseId !== pack.caseId)]
      playing = manual = false
      keys.active = false
      tab = 'cases'
      setCase(0, true)
      controls()
      notify('已载入 ' + pack.caseId)
    } catch (error) {
      notify((error as Error).message)
    }
  }
}
function controls() {
  const offline = busy || preparing
  btn('run').disabled = offline
  btn('run').querySelector('span')!.textContent = busy ? '正在运行自愈闭环' : '一键运行四阶自愈闭环'
  select.disabled = offline
  btn('export').disabled = !cases.length || offline
  for (const name of ['buggy', 'healed', 'compare'] as Mode[]) {
    btn(name).disabled = offline || (name !== 'buggy' && !healed)
    btn(name).classList.toggle('selected', mode === name)
    btn(name).setAttribute('aria-pressed', String(mode === name))
  }
  for (const name of ['manual', 'grid', 'socket', 'step', 'replay'])
    btn(name).disabled = offline || ((name === 'step' || name === 'replay') && !cases.length)
  for (const [id, value] of [
    ['manual', manual],
    ['grid', world?.showGrid],
    ['socket', world?.showSocket],
  ] as const)
    btn(id).setAttribute('aria-pressed', String(!!value))
  btn('manual').querySelector('span')!.textContent = manual ? '退出试玩' : '接管试玩'
  btn('replay').innerHTML = icon(playing ? 'pause' : 'play', 12)
  btn('replay').setAttribute('aria-label', playing ? '暂停重放' : '重放缺陷序列')
  el('split-label').textContent = mode === 'compare' ? 'HEALED' : ''
  const chip = el('state-chip')
  chip.className =
    'state-chip' + (mode === 'healed' && report ? (report.verification.passed ? ' pass' : ' fail') : '')
  chip.innerHTML =
    icon(manual ? 'game' : mode === 'healed' ? 'check' : mode === 'compare' ? 'split' : 'scan', 12) +
    ' ' +
    (manual
      ? '手动试玩'
      : mode === 'healed'
        ? report?.verification.passed
          ? '修后验证 · PASS'
          : report
            ? '修后复测 · FAIL'
            : '修后待验证'
        : mode === 'compare'
          ? '同步对照 · BUGGY'
          : '修前缺陷态 · BUGGY')
  scrub.disabled = offline || !cases.length || manual
  btn('step').disabled ||= manual
  const workshop = el('workshop-button')
  if (workshop) (workshop as HTMLButtonElement).disabled = offline
  inspector()
  timeline()
  transport()
}
function transport() {
  const tick = manual ? current().state.tick : cursor
  el('tick').textContent = String(tick).padStart(4, '0')
  scrub.value = String(cursor)
  const s = current().state
  el('play-hud').textContent = manual
    ? s.won
      ? '通关 · 点击接管可重开'
      : !s.hp
        ? '角色倒下 · 退出后重新接管'
        : `HP ${s.hp} · 弹反 ${s.parries} · WASD / J K Space`
    : playing || cursor > 0
      ? liveMeasurement()
      : ''
}
function liveMeasurement() {
  const pack = cases[caseIndex]
  if (!pack) return ''
  const games = mode === 'compare' && healed ? [bug, healed] : [current()]
  const readings = (measure: (game: Game) => string) => games.map(measure).join(' / ')
  switch (pack.detectedDefect.code) {
    case 'NAV_STUCK':
      return (
        '位移 ' +
        readings((g) =>
          Math.hypot(g.state.x - pack.initialState.x, g.state.z - pack.initialState.z).toFixed(2),
        ) +
        ' m'
      )
    case 'INPUT_EDGE_LOST':
      return '弹反触发 ' + readings((g) => String(g.state.parries - pack.initialState.parries)) + ' 次'
    case 'SOCKET_OFFSET':
      return '腕部到握点 ' + readings((g) => (g.socket().meters * 100).toFixed(1)) + ' cm'
    case 'SPAWN_DAMAGE':
      return '生命值 ' + readings((g) => String(g.state.hp)) + ' HP'
    case 'HIGHLIGHT_CLIP':
      return (
        '六机位高光 ' +
        readings((g) => String(visualSummary(g === bug ? images : fixedImages).clipped)) +
        ' px'
      )
    case 'LOW_EXPOSURE':
      return '平均亮度 ' + readings((g) => visualSummary(g === bug ? images : fixedImages).mean.toFixed(1))
    default:
      return pack.detectedDefect.code
  }
}
function setCase(index: number, restore = false) {
  const pack = cases[index]
  if (!pack) return
  caseIndex = index
  cursor = 0
  playing = false
  scrub.max = String(pack.actions.length)
  scrub.value = '0'
  el('duration').textContent = '/ ' + String(pack.actions.length).padStart(4, '0')
  if (restore) seek(0)
  if (tab === 'cases') inspector()
}
function seek(t: number) {
  const pack = cases[caseIndex]
  if (!pack) return
  cursor = Math.max(0, Math.min(Math.floor(t), pack.actions.length))
  bug.reset(pack.initialState)
  healed?.reset(pack.initialState)
  for (const a of pack.actions.slice(0, cursor)) {
    bug.step(a.dt, a.input)
    healed?.step(a.dt, a.input)
  }
  transport()
}
function advance() {
  const pack = cases[caseIndex],
    a = pack?.actions[cursor]
  if (!a) return
  if (!cursor || bug.state.tick !== a.tick || (healed && healed.state.tick !== a.tick)) seek(cursor)
  bug.step(a.dt, a.input)
  healed?.step(a.dt, a.input)
  cursor++
  transport()
}
function changeMode(next: Mode) {
  if (next !== 'buggy' && !healed) return
  mode = next
  keys.reset()
  if (manual && next === 'compare') {
    manual = false
    keys.active = false
  }
  if (!manual) seek(cursor)
  renderFrames()
  controls()
}
function facts() {
  el('scene-title').textContent = scene.title
  el('scene-id').textContent = 'SCENE ' + ids[scene.id] + ' / ' + (scene.id === 'forge' ? 'GEN' : 'LAB')
  el('scene-en').textContent = english[scene.id]
  el('seed').textContent = String(scene.seed)
  el('file-path').textContent = sceneFile(scene)
  select.value = scene.id
  el('workshop-button')?.remove()
  if (scene.id === 'forge') {
    const b = document.createElement('button')
    b.id = 'workshop-button'
    b.className = 'workshop-trigger'
    b.textContent = '造关 / 下载'
    b.onclick = workshop
    select.parentElement!.before(b)
  }
}
async function baseline() {
  const version = ++selectedRevision
  preparing = true
  controls()
  await paint()
  if (version !== selectedRevision) return
  const game = window.__GAME_DEBUG__
  before = probe(game)
  images = world.capture(game)
  cases = [...before.cases, ...visualCases(game, images)]
  world.setGrid(before.stuck)
  if (cases.length) setCase(0)
  game.reset()
  preparing = false
  phase = -1
  timeline()
  renderFrames()
  controls()
}
async function loadScene(spec: SceneSpec, generatedBy = 'Deterministic Engine', rules = original(spec)) {
  if (busy) throw Error('当前闭环正在执行')
  preparing = true
  playing = false
  manual = false
  keys.active = false
  keys.reset()
  source?.close()
  report = undefined
  patch = undefined
  scene = spec
  creator = generatedBy
  bug = new Game(scene, rules)
  healed = undefined
  before = after = undefined
  images = []
  fixedImages = []
  cases = []
  imported = undefined
  cursor = caseIndex = camera = 0
  mode = 'buggy'
  tab = 'metrics'
  phase = -1
  events = []
  lastEvent = ''
  review = { source: '', note: '' }
  world.showGrid = false
  world.showSocket = false
  world.load(spec)
  world.bind(bug)
  facts()
  renderFrames()
  await baseline()
}
function ingest(items: StageEvent[]) {
  for (const e of items) if (!events.some((old) => old.seq === e.seq)) events.push(e)
  events.sort((a, b) => a.seq - b.seq)
  timeline()
}
async function execute(): Promise<Report> {
  if (preparing) throw Error('场景正在装载')
  busy = true
  manual = playing = false
  keys.active = false
  keys.reset()
  mode = 'buggy'
  report = undefined
  patch = undefined
  healed = undefined
  after = undefined
  fixedImages = []
  events = []
  let url = ''
  function stage(i: number, msg: string) {
    phase = i
    lastEvent = msg
    controls()
  }
  try {
    stage(0, 'Creator 正在读取场景工程与规则')
    await paint()
    const run = await api<{ id: string; events: StageEvent[] }>('/api/runs', { scene, replay: imported })
    url = '/api/runs/' + run.id
    source?.close()
    source = new EventSource(url + '/events')
    source.onmessage = (e) => ingest([JSON.parse(e.data)])
    ingest(run.events)
    stage(1, 'Playtest Probe 正在执行八向扫描与脉冲输入')
    await paint()
    const game = window.__GAME_DEBUG__
    game.reset(initial(scene))
    before = probe(game)
    world.setGrid(before.stuck)
    ingest((await api<{ events: StageEvent[] }>(url + '/probes', { physics: before })).events)
    stage(2, '采集六个无标签 WebGL 机位，等待独立盲审')
    await paint()
    const cameraPlan =
      imported && ['HIGHLIGHT_CLIP', 'LOW_EXPOSURE'].includes(imported.detectedDefect.code)
        ? imported
        : undefined
    images = world.capture(game, cameraPlan)
    cases = [...before.cases, ...visualCases(game, images)]
    renderFrames()
    if (imported) cases = [imported, ...cases.filter((c) => c.caseId !== imported!.caseId)]
    const visual = await api<{ review: typeof review; events: StageEvent[] }>(url + '/vision', {
      frames: images,
      repeatHashes: world.capture(game, cameraPlan).map((f) => f.frameHash),
    })
    review = visual.review
    ingest(visual.events)
    stage(3, '正在编译规则补丁并热应用')
    await paint()
    const result = await api<{ patch: Patch; events: StageEvent[] }>(url + '/patch', {})
    patch = result.patch
    ingest(result.events)
    healed = new Game(scene, patch.rules)
    world.bind(healed)
    mode = 'healed'
    if (cases.length) setCase(Math.min(caseIndex, cases.length - 1))
    inspector()
    await paint()
    const fixed = window.__GAME_DEBUG__
    after = probe(fixed)
    fixedImages = world.capture(fixed, cameraPlan)
    const verification = await api<Verification>(url + '/verify', {
      physics: after,
      frames: fixedImages,
      repeatHashes: world.capture(fixed, cameraPlan).map((f) => f.frameHash),
    })
    const measurements = (shots: Capture[]) => shots.map(({ image: _image, ...pixels }) => pixels)
    report = {
      scene: scene.id,
      seed: scene.seed,
      gpu: world.gpu(),
      creator,
      before,
      after,
      beforePixels: visualSummary(images),
      afterPixels: visualSummary(fixedImages),
      beforeCameras: measurements(images),
      afterCameras: measurements(fixedImages),
      patch,
      verification,
      review,
    }
    ingest(verification.events)
    phase = -1
    lastEvent = verification.passed
      ? `回归通过 · ${verification.traces.length} 个确定性重放用例`
      : '回归仍有缺陷 · ' + verification.open.map((d) => d.code).join('、')
    seek(0)
    renderFrames()
    return report
  } catch (e) {
    phase = -1
    lastEvent = '运行中断 · ' + (e as Error).message
    notify(lastEvent)
    throw e
  } finally {
    busy = false
    source?.close()
    controls()
  }
}
function run() {
  if (!runTask) runTask = execute().finally(() => (runTask = null))
  return runTask
}
async function generate(prompt: string, base?: SceneSpec) {
  if (busy || preparing) throw Error('正在执行，请稍后再试')
  preparing = true
  controls()
  try {
    const result = await api<{ scene: SceneSpec; source: string; rulesSource: string }>('/api/generate', {
      prompt,
      base,
    })
    await loadScene(result.scene, result.source, parseRules(result.rulesSource).rules)
  } finally {
    preparing = false
    controls()
  }
  return await run()
}
function download(filename: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type })),
    anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 15000)
}
function showDialog(title: string, html: string) {
  modal.classList.toggle('drawer', title === 'DGX Spark 部署拓扑')
  el('modal-title').textContent = title
  el('modal-body').innerHTML = html
  if (!modal.open) modal.showModal()
}
function workshop() {
  showDialog(
    '自由造关工坊',
    `<div class="author-mode"><label for="pitch">一句话描述玩法、地貌与机关</label><select id="author-mode" aria-label="创作方式"><option value="new">新建关卡</option><option value="revise">改造当前关卡</option></select></div><textarea id="pitch" maxlength="800">${esc(scene.prompt || presets[0])}</textarea><div class="inspirations">${['熔岩断桥', '寒夜剑阵', '沙海遗迹'].map((s, i) => `<button data-preset="${i}">${s}</button>`).join('')}</div><p>生成后会立即执行试玩、六机位盲审与补丁回归。<br>当前工程由 ${esc(creator)} 生成，含 ${scene.blocks.length} 个场景碰撞体。</p><details class="source-preview"><summary>查看生成的关卡与规则代码</summary><pre>${esc(emitProgram(scene, healed?.rules || bug.rules))}</pre></details><div class="dialog-actions"><button id="standalone" class="secondary">${icon('download')}单文件 HTML</button><button id="generate" class="primary">${icon('bolt')}生成并自愈</button></div>`,
  )
  el<HTMLSelectElement>('author-mode').onchange = () => {
    const pitch = el<HTMLTextAreaElement>('pitch')
    pitch.value = el<HTMLSelectElement>('author-mode').value === 'revise' ? '' : scene.prompt
    pitch.placeholder = '例如：保留双柱与桥面，把熔岩改成雪峡，并移除落石。'
    pitch.focus()
  }
  for (const b of document.querySelectorAll<HTMLElement>('[data-preset]'))
    b.onclick = () => (el<HTMLTextAreaElement>('pitch').value = presets[Number(b.dataset.preset)])
  btn('generate').onclick = () => {
    const text = el<HTMLTextAreaElement>('pitch').value.trim()
    if (!text) {
      el('pitch').focus()
      return
    }
    const base = el<HTMLSelectElement>('author-mode').value === 'revise' ? scene : undefined
    modal.close()
    void generate(text, base).catch((e) => notify(e.message))
  }
  btn('standalone').onclick = async () => {
    try {
      const res = await fetch('/standalone.js')
      if (!res.ok) throw Error('独立运行时读取失败')
      const runtime = (await res.text()).replace(/<\/script/gi, '<\\/script')
      const program = emitProgram(scene, healed?.rules || bug.rules)
      const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(scene.title)}</title><style>*{box-sizing:border-box}body{margin:0;background:#0b0e14;color:#e3eaec;font:15px system-ui}main{height:100dvh;display:flex;flex-direction:column}header,footer{padding:12px 18px;background:#151b24;display:flex;align-items:center;gap:14px;flex-wrap:wrap}strong{color:#f4ab61}canvas{width:100%;flex:1;min-height:0;display:block}button{margin-left:auto;background:#f4ab61;padding:6px 10px;border:0;border-radius:4px}</style><main><header><strong>${esc(scene.title)}</strong><span id="status"></span><button>重新开始</button></header><canvas tabindex="0"></canvas><footer>WASD 移动 · J 挥刀 · K 弹反 · Space 跳跃 · 击败傀儡并抵达山门</footer></main><script>${runtime}</script><script>${program}</script></html>`
      download('webgame-' + scene.seed + '.html', html, 'text/html;charset=utf-8')
      notify('单文件游戏已导出')
    } catch (e) {
      notify((e as Error).message)
    }
  }
}
function deploy() {
  showDialog(
    'DGX Spark 部署拓扑',
    `<div class="hardware">${icon('cpu', 30)}<div><h3>NVIDIA DGX Spark</h3><small>GB10 · 128 GB 统一内存 · 单节点</small></div></div>
    <div class="topology"><div class="full"><b>${icon('scan')} Chromium WebGL 2 探针池</b><small>Playwright · 2 个并发槽 · :4581</small></div>
    <div class="flow-label full">↓　实际步进与六机位 PNG</div>
    <div class="full"><b>${icon('terminal')} Agent Workbench</b><small>HTTP / SSE · AST 补丁与回归 · :4580</small></div>
    <div class="flow-label full">↓　OpenAI 兼容推理接口</div>
    <div><b>Creator / Text</b><small>Qwen3-32B<br>SGLang · :30000</small></div><div><b>Blind Visual Critic</b><small>Qwen2.5-VL-32B<br>SGLang · :30001</small></div></div>
    <p>双模型并驻使用官方 4-bit 权重。含系统与探针的统一内存预算估算为 65–97 GiB。</p>
    <code class="command">cd deploy/dgx-spark<br>cp .env.dgx-spark.example .env.dgx-spark<br>./launch-sglang-gb10.sh up</code>
    <div class="deploy-links"><a href="/deploy/dgx-spark/README.md" download>${icon('download', 13)} 部署手册</a><a href="/deploy/dgx-spark/docker-compose.dgx-spark.yml" download>${icon('file', 13)} Compose</a></div>`,
  )
}
btn('critic-details').onclick = () => {
  const shots = mode === 'healed' && fixedImages.length ? fixedImages : images
  const rows = shots
    .map(
      (f, i) =>
        `<tr><td>C0${i + 1} · ${cameraNames[i]}</td><td>${((f.clipped / (f.width * f.height)) * 100).toFixed(2)}%</td><td>${f.contrast}</td><td class="${f.clipped || f.mean < darkLimit ? 'bad' : 'good'}">${f.clipped ? '高光溢出' : f.mean < darkLimit ? '过暗' : 'PASS'}</td></tr>`,
    )
    .join('')
  showDialog(
    '六机位盲审记录',
    `<table class="measure"><thead><tr><th>机位</th><th>过曝率</th><th>对比度 Δ</th><th>判定</th></tr></thead><tbody>${rows}</tbody></table><p>每帧 256 × 144。过曝按 RGB 三通道均 ≥ 248 统计，对比度取亮度直方图 P90 与 P10 之差。</p><p>${esc(review.source || '本地像素探针')} · ${esc(review.note || '基线样本已采集，运行闭环可获得独立盲审记录。')}</p>`,
  )
}
btn('run').onclick = () => void run().catch(() => {})
btn('deploy').onclick = deploy
btn('close-modal').onclick = () => modal.close()
modal.addEventListener('click', (e) => {
  if (e.target === modal) {
    const r = modal.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) modal.close()
  }
})
select.onchange = () =>
  void loadScene(sample(select.value as SceneId))
    .then(() => {
      if (scene.id === 'forge') workshop()
    })
    .catch((e) => notify(e.message))
btn('export').onclick = () => {
  const pack = cases[caseIndex]
  if (pack) {
    download(pack.caseId + '.json', JSON.stringify(pack, null, 2), 'application/json')
    notify('已导出 ' + pack.caseId + '.json')
  }
}
for (const k of ['buggy', 'healed', 'compare'] as Mode[]) btn(k).onclick = () => changeMode(k)
for (const k of ['metrics', 'diff', 'cases'])
  btn(k + '-tab').onclick = () => {
    tab = k
    inspector()
  }
el('strip').addEventListener('click', (e) => {
  const n = (e.target as HTMLElement).closest<HTMLElement>('[data-camera]')
  if (n && world) {
    camera = Number(n.dataset.camera)
    world.setCamera(camera)
    renderFrames()
  }
})
el('inspector-content').addEventListener('click', (e) => {
  const n = (e.target as HTMLElement).closest<HTMLElement>('[data-case]')
  if (n && !busy) {
    manual = false
    keys.active = false
    setCase(Number(n.dataset.case), true)
    controls()
  }
})
btn('grid').onclick = () => {
  world.showGrid = !world.showGrid
  controls()
}
btn('socket').onclick = () => {
  world.showSocket = !world.showSocket
  if (world.showSocket) {
    camera = 2
    world.setCamera(2)
    renderFrames()
  }
  controls()
}
btn('expand').onclick = () => el('viewport').parentElement!.classList.toggle('wide')
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') el('viewport').parentElement!.classList.remove('wide')
})
btn('replay').onclick = () => {
  manual = false
  keys.active = false
  if (cursor >= cases[caseIndex].actions.length || (!playing && cursor === 0)) seek(0)
  playing = !playing
  controls()
}
btn('step').onclick = () => {
  playing = false
  advance()
  controls()
}
scrub.oninput = () => {
  playing = false
  seek(Number(scrub.value))
  controls()
}
btn('manual').onclick = () => {
  playing = false
  manual = !manual
  keys.active = manual
  keys.reset()
  if (manual) {
    if (mode === 'compare') mode = 'healed'
    current().reset()
    el('world').focus()
    notify('WASD 移动 · J 挥刀 · K 弹反 · Space 跳跃，抵达山门通关')
  } else seek(cursor)
  controls()
  renderFrames()
}
const canvas = el<HTMLCanvasElement>('world')
let drag: number | undefined
canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId)
  drag = e.clientX
})
canvas.addEventListener('pointermove', (e) => {
  if (drag !== undefined && world) {
    world.orbit(e.clientX - drag)
    drag = e.clientX
  }
})
canvas.addEventListener('pointerup', () => (drag = undefined))
canvas.addEventListener('pointercancel', () => (drag = undefined))
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault()
    world?.dolly(e.deltaY)
  },
  { passive: false },
)
let last = performance.now(),
  acc = 0,
  fpsTime = last,
  count = 0
function animate(now: number) {
  acc += Math.min(now - last, 120)
  last = now
  while (acc >= DT) {
    if (manual) {
      current().step(DT, keys.input(now - acc + DT))
      transport()
    } else if (playing) {
      advance()
      if (cursor >= cases[caseIndex].actions.length) {
        playing = false
        controls()
      }
    }
    acc -= DT
  }
  world.render(
    current().state,
    current().rules,
    mode === 'compare' && healed ? { state: healed.state, rules: healed.rules } : undefined,
  )
  count++
  if (now - fpsTime >= 1000) {
    lastFPS = Math.min(999, Math.round((count * 1000) / (now - fpsTime))) + ' FPS'
    el('fps').textContent = lastFPS
    fpsTime = now
    count = 0
  }
  requestAnimationFrame(animate)
}
async function boot() {
  facts()
  timeline()
  try {
    world = new World(canvas, scene)
    world.bind(bug)
    el('foot-status').textContent =
      'WebGL 2 · ' + (world.gpu().includes('Metal') ? 'Apple Metal' : 'Renderer online')
    window.__WORKBENCH__ = {
      run,
      load: (id) => loadScene(sample(id)),
      generate,
      report: () => report,
      replay: () => cases[caseIndex],
      seek,
      gpu: () => world.gpu(),
      ready: () => !preparing && !busy,
    }
    requestAnimationFrame(animate)
    await baseline()
    const backend = await api<{ label: string }>('/api/backend')
    el('backend').innerHTML = '<span class="dot"></span>' + esc(backend.label)
  } catch (e) {
    const error = el('gl-error')
    error.hidden = false
    error.textContent = '工作台初始化失败 · ' + (e as Error).message
    lastEvent = error.textContent
    timeline()
    console.error(e)
  }
}
void boot()
