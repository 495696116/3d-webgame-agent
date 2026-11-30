import { icon as i } from './icons'
export const esc = (s: unknown) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  )
export const logo = `<svg viewBox="0 0 42 42" fill="none" aria-hidden="true"><path transform="translate(1 0)" d="m20 2 16 9-6.2 3.6L20 9l-6.2 3.6 15.8 9.2v7.4L7.5 16.5V10z" fill="#f8b566"/><path d="M5 17.8 20.8 27v7.2L5 25.1zm18 10.4 7.1-4.1v7.1L23 35.3zm9-11.5 5-3v16l-5 3z" fill="#d98943"/></svg>`
export const template = `
<header class="mast">
 <div class="brand">${logo}<strong>3D WebGame <em>Agent</em></strong></div>
 <div class="mast-tools"><span class="backend" id="backend"><span class="dot"></span>Deterministic Engine</span><button id="deploy" class="quiet">${i('network')}<span>DGX Spark</span></button><button id="export" class="quiet" disabled>${i('download')}<span>导出重放包</span></button></div>
</header>
<main>
 <section class="work-title">
  <div><div class="title-line"><span class="title-mark"></span><h1>自动试玩与自愈工作台</h1></div><p>3D 造关、Bot 实跑与多机位回归</p></div>
  <button id="run" class="primary" disabled>${i('play', 16)}<span>一键运行四阶自愈闭环</span></button>
 </section>
 <div class="workgrid">
 <section class="leftcol">
  <article class="panel viewport-panel">
   <div class="panelhead"><h2>${i('box')}实时场景视口</h2><div class="scene-picker">${i('layers', 14)}<select aria-label="切换样板" id="scene-select"><option value="ridge">样板 01 · 断刃山道</option><option value="bridge">样板 02 · 寒桥试剑</option><option value="forge">样板 03 · 自由造关工坊</option></select>${i('chevron', 13)}</div></div>
   <div class="viewport" id="viewport"><canvas id="world" tabindex="0" aria-label="3D 关卡实时视口，可拖动旋转并用滚轮缩放"></canvas>
    <div class="view-hud"><div class="scene-id" id="scene-id"></div><h3 id="scene-title"></h3><p id="scene-en"></p></div>
    <div class="fps" id="fps">WebGL 2</div>
    <div class="state-chip" id="state-chip"></div><div class="axis" aria-hidden="true"><span>Y</span><b></b><i></i><em>X</em><small>Z</small></div>
    <div id="play-hud"></div><div id="split-label"></div><div id="gl-error" hidden></div>
   </div>
   <div class="view-tools"><div class="seg" role="group" aria-label="场景版本"><button id="buggy" class="selected">修前 Buggy</button><button id="healed" disabled>修后 Healed</button><button id="compare" aria-label="双态对比" title="双态对比" disabled>${i('split')}</button></div>
    <div class="overlays"><button id="grid" title="八向碰撞热力网格" aria-label="八向碰撞热力网格">${i('grid')}</button><button id="socket" title="骨骼握点探针线框" aria-label="骨骼握点探针线框">${i('bone')}</button><button id="expand" title="展开视口" aria-label="展开视口">${i('expand')}</button></div>
    <button class="takeover" id="manual">${i('game')}<span>接管试玩</span></button>
   </div>
   <div class="transport"><button id="replay" aria-label="重放缺陷序列" title="重放缺陷序列" disabled>${i('play', 12)}</button><button id="step" aria-label="逐帧前进" title="逐帧前进" disabled>${i('step', 13)}</button><b>TICK <strong id="tick">0000</strong></b><div class="scrub-track"><span id="sample-marks"></span><input id="scrub" type="range" aria-label="重放帧号" min="0" max="0" value="0"></div><span id="duration">/ 0000</span><label>SEED <strong id="seed">—</strong></label><div id="sample-anchors" title="视觉采样锚点"></div></div>
  </article>
  <article class="panel film-panel"><div class="panelhead"><h2>${i('film')}多机位盲审<small id="film-version"></small></h2><button id="critic-details" class="panel-meta" title="查看六机位像素统计与盲审记录">6-CAMERA CONTACT SHEET ${i('chevron', 12)}</button></div><div class="strip" id="strip"></div></article>
 </section>
 <aside class="rightcol">
  <article class="panel agent-panel"><div class="panelhead"><h2>${i('network')}自愈流水线</h2><span class="counter" id="stage-counter">0 / 4</span></div><div class="stages" id="stages"></div><div class="run-foot">${i('terminal', 13)}<span id="event-line" role="status">正在装载场景契约</span></div></article>
  <article class="panel inspector"><div class="inspector-tabs" role="tablist"><button id="metrics-tab" role="tab" aria-selected="true">${i('pulse')}探针指标</button><button id="diff-tab" role="tab" aria-selected="false">${i('code')}补丁 Diff</button><button id="cases-tab" role="tab" aria-selected="false">${i('file')}重放用例</button></div><div class="audit-facts"><span><b id="case-count">—</b> 可重放缺陷</span><span><b id="camera-count">—</b> 实测机位</span></div><div id="inspector-content"></div></article>
 </aside></div>
 <footer class="statusbar"><span><i class="dot"></i> <b id="foot-status">WebGL 2</b></span><span class="footer-file">${i('folder', 12)} <span id="file-path">scenes/ridge/rules.ts</span></span><span class="status-end">${i('clock', 12)} Fixed step <b>16.667 ms</b></span></footer>
</main>
<dialog id="modal"><div class="dialog-head"><h2 id="modal-title"></h2><button id="close-modal" aria-label="关闭">${i('close')}</button></div><div id="modal-body"></div></dialog>
<div id="toast" role="status" hidden></div>
`
