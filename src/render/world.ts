import { platformPosition } from '../core/mechanics'
import type { Physics } from '../core/probes'
import * as T from 'three'
import { Game, initial } from '../core/engine'
import { DT, type Point, type Rules, type SceneSpec, type State } from '../core/model'
import { histogram, motionPlan, type Capture } from '../core/probes'
import { createRig } from '../core/rig'
import { scenery } from './scenery'
import { PlayerOcclusion, sceneryOccluder } from './occlusion'

export const cameraNames = ['正视全景', '俯视 45°', '侧视特写', '逆光仰视', '运动 T+0', '运动 T+12']
export const WIDTH = 256,
  HEIGHT = 144
const v = (x: number, y: number, z: number) => new T.Vector3(x, y, z)
function character(enemy = false) {
  const rig = createRig()
  const add = (parent: T.Object3D, g: T.BufferGeometry, c: number, x: number, y: number, z: number) => {
    const obj = new T.Mesh(g, new T.MeshStandardMaterial({ color: c, roughness: 0.74, flatShading: true }))
    obj.position.set(x, y, z)
    parent.add(obj)
    return obj
  }
  const cloth = enemy ? 0x5b6978 : 0x203e4a,
    trim = enemy ? 0xc09764 : 0xc35c3a,
    pale = enemy ? 0x859ba1 : 0xe4bf91
  add(rig.root, new T.ConeGeometry(0.36, 0.63, 6), cloth, 0, 0.67, 0)
  add(rig.root, new T.CylinderGeometry(0.25, 0.2, 0.46, 6), cloth, 0, 0.95, 0)
  add(rig.root, new T.CylinderGeometry(0.24, 0.24, 0.09, 7), trim, 0, 0.81, 0)
  add(rig.root, new T.IcosahedronGeometry(0.205, 0), pale, 0, 1.32, 0.02)
  const hat = add(rig.root, new T.ConeGeometry(0.38, 0.19, 8), enemy ? 0x4b545c : 0x9d8762, 0, 1.48, 0)
  hat.rotation.z = -0.09
  const legs: T.Group[] = []
  for (const side of [-1, 1]) {
    const hip = new T.Group()
    hip.position.set(side * 0.14, 0.5, 0)
    rig.root.add(hip)
    legs.push(hip)
    add(hip, new T.CylinderGeometry(0.088, 0.09, 0.46, 5), 0x333c42, 0, -0.22, 0)
    add(hip, new T.BoxGeometry(0.17, 0.14, 0.28), 0x353433, 0, -0.42, 0.055)
    add(rig.root, new T.IcosahedronGeometry(0.17, 0), trim, side * 0.22, 1.07, 0)
  }
  add(rig.shoulder, new T.CylinderGeometry(0.089, 0.07, 0.31, 5), cloth, 0.075, -0.11, 0.035).rotation.z =
    0.48
  add(rig.wrist, new T.IcosahedronGeometry(0.083, 0), pale, 0, 0, 0)
  const hand = add(rig.root, new T.CylinderGeometry(0.09, 0.075, 0.36, 6), cloth, -0.29, 0.9, -0.02)
  hand.rotation.z = -0.29
  const sword = new T.Group()
  sword.rotation.z = -0.47
  rig.grip.add(sword)
  add(sword, new T.CylinderGeometry(0.032, 0.033, 0.22, 6), 0x513c2c, 0, 0, 0)
  add(sword, new T.BoxGeometry(0.22, 0.038, 0.087), 0xcfa160, 0, 0.12, 0)
  add(sword, new T.ConeGeometry(0.066, 0.91, 4), 0xc3d6d6, 0, 0.59, 0)
  return { ...rig, legs }
}
const vert = `varying vec2 uv0; void main(){ uv0=uv; gl_Position=vec4(position.xy,0.,1.); }`
export const bloomPeakLimit = 3
const frag = `varying vec2 uv0; uniform sampler2D frame; uniform vec2 texel; uniform float exposure;
uniform bool measureBloom; uniform float bloomLimit;
float peak(vec3 c){return max(c.r,max(c.g,c.b));}
vec3 bloomInput(vec3 c){return c * min(1., bloomLimit / max(.001, peak(c)));}
vec3 bloomSource(vec3 c){return c*max(0.,1.-1.6/max(.001,peak(c)));}
vec3 bright(vec2 p){return bloomInput(bloomSource(texture2D(frame,p).rgb));}
void main(){
 vec3 c=texture2D(frame,uv0).rgb;
 if(measureBloom){
  vec3 source=bloomSource(c);
  float raw=peak(source), limited=peak(bloomInput(source));
  bool valid=raw>=0. && limited>=0. && limited<=bloomLimit+0.0001;
  float code=floor(clamp(raw,0.,6553.5)*10.+.5);
  gl_FragColor=vec4(mod(code,256.)/255.,clamp(limited/25.5,0.,1.),valid?0.:1.,floor(code/256.)/255.);
  return;
 }
 vec3 glow=bright(uv0)*.20;
 for(int i=0;i<8;i++){float a=float(i)*.785398;vec2 off=vec2(cos(a),sin(a));glow+=bright(uv0+off*texel*2.)*.072+bright(uv0+off*texel*4.2)*.028;}
 c=1.-exp(-max(vec3(0.),(c+glow*.34)*exposure));
 c=mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(vec3(.0031308),c));
 gl_FragColor=vec4(c,1.); }`
function disposeScene(scene: T.Object3D) {
  const mats = new Set<T.Material>(),
    geos = new Set<T.BufferGeometry>()
  scene.traverse((o) => {
    if (o instanceof T.InstancedMesh) o.dispose()
    if (o instanceof T.Mesh || o instanceof T.Line || o instanceof T.Points) {
      geos.add(o.geometry)
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) mats.add(m)
    }
  })
  for (const g of geos) g.dispose()
  for (const m of mats) m.dispose()
}
export class World {
  renderer: T.WebGLRenderer
  private scene = new T.Scene()
  private camera = new T.PerspectiveCamera(38, 1, 0.12, 140)
  private output = new T.WebGLRenderTarget(WIDTH, HEIGHT, { depthBuffer: false })
  private hdr = new T.WebGLRenderTarget(1, 1, {
    type: T.HalfFloatType,
    depthBuffer: true,
    minFilter: T.LinearFilter,
    magFilter: T.LinearFilter,
  })
  private post = new T.Scene()
  private postCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private shader = new T.ShaderMaterial({
    vertexShader: vert,
    fragmentShader: frag,
    uniforms: {
      frame: { value: this.hdr.texture },
      texel: { value: new T.Vector2() },
      exposure: { value: 1 },
      measureBloom: { value: false },
      bloomLimit: { value: bloomPeakLimit },
    },
    depthWrite: false,
    depthTest: false,
  })
  private environment: T.WebGLRenderTarget
  private scenery!: ReturnType<typeof scenery>
  private occlusion?: PlayerOcclusion
  private hero!: ReturnType<typeof character>
  private enemy!: ReturnType<typeof character>
  private shadowLight!: T.DirectionalLight
  private ring!: T.Mesh
  private rock!: T.Mesh
  private groundShadow!: T.Mesh
  private playerMarker!: T.Mesh<T.TorusGeometry, T.MeshBasicMaterial>
  private split = false
  private probeLine!: T.Line
  private anchors: T.Mesh[] = []
  private grid = new T.Group()
  private fixedGrid = new T.Group()
  private repaired?: Game
  private alternate?: World
  private ownsRenderer: boolean
  private keyMeshes: T.Mesh[] = []
  private gate?: T.Mesh
  private platform?: T.Mesh
  private scratch = document.createElement('canvas')
  private bytes = new Uint8Array(WIDTH * HEIGHT * 4)
  private pose = 0
  private yaw = 0
  private zoom = 1
  private lastShadowRules = ''
  private resizing?: ResizeObserver
  width = 1
  height = 1
  showGrid = false
  showSocket = false
  constructor(
    public canvas: HTMLCanvasElement,
    public spec: SceneSpec,
    shared?: { renderer: T.WebGLRenderer; environment: T.WebGLRenderTarget },
  ) {
    this.ownsRenderer = !shared
    this.renderer =
      shared?.renderer ??
      new T.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: false,
      })
    this.renderer.autoClear = true
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = T.PCFSoftShadowMap
    this.renderer.shadowMap.autoUpdate = false
    this.post.add(new T.Mesh(new T.PlaneGeometry(2, 2), this.shader))
    if (shared) this.environment = shared.environment
    else {
      const env = new T.Scene()
      env.background = new T.Color(0.18, 0.24, 0.26)
      // HDR area emitters reflected by the PBR canopy. Their radiance is convolved by PMREM.
      for (const [x, y, z, size, energy] of [
        [-3, 6, 3, 5, 85],
        [4, 3, -4, 3.6, 56],
        [-2, 2, -6, 2, 34],
      ]) {
        const panel = new T.Mesh(
          new T.PlaneGeometry(size, size * 0.68),
          new T.MeshBasicMaterial({
            color: new T.Color(energy, energy * 0.98, energy * 0.95),
            side: T.DoubleSide,
          }),
        )
        panel.position.set(x, y, z)
        panel.lookAt(0, 0, 0)
        env.add(panel)
      }
      const pmrem = new T.PMREMGenerator(this.renderer)
      this.environment = pmrem.fromScene(env, 0.03, 0.1, 30)
      pmrem.dispose()
      disposeScene(env)
    }
    this.scratch.width = WIDTH
    this.scratch.height = HEIGHT
    this.load(spec)
    if (!shared) {
      this.resizing = new ResizeObserver(() => this.resize())
      this.resizing.observe(canvas)
      this.resize()
    }
  }
  resize() {
    const r = this.canvas.getBoundingClientRect(),
      factor = Math.min(devicePixelRatio || 1, 1.5)
    const w = Math.max(2, Math.round(r.width * factor)),
      h = Math.max(2, Math.round(r.height * factor))
    if (w !== this.width || h !== this.height) {
      this.width = w
      this.height = h
      this.renderer.setSize(w, h, false)
    }
  }
  load(spec: SceneSpec) {
    this.shadowLight?.shadow.dispose()
    this.occlusion?.dispose()
    disposeScene(this.scene)
    this.scene = new T.Scene()
    this.grid = new T.Group()
    this.fixedGrid = new T.Group()
    this.repaired = undefined
    this.alternate?.dispose()
    this.alternate = undefined
    this.keyMeshes = []
    this.gate = this.platform = undefined
    this.spec = spec
    this.pose = 0
    this.yaw = 0
    this.zoom = 1
    this.lastShadowRules = ''
    this.scenery = scenery(this.scene, spec, this.environment.texture)
    const p = this.scenery.palette
    this.scene.fog = new T.FogExp2(p.mist, 0.023)
    const sky = new T.Mesh(
      new T.SphereGeometry(100, 32, 16),
      new T.ShaderMaterial({
        side: T.BackSide,
        depthWrite: false,
        uniforms: {
          top: { value: new T.Color(p.sky) },
          horizon: { value: new T.Color(p.mist) },
          sun: { value: new T.Color(p.sun) },
        },
        vertexShader: `varying vec3 dir;void main(){dir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
        fragmentShader: `varying vec3 dir;uniform vec3 top;uniform vec3 horizon;uniform vec3 sun;
    void main(){vec3 d=normalize(dir);float k=smoothstep(-.04,.48,d.y);vec3 c=mix(horizon,top,k);float s=max(0.,dot(d,normalize(vec3(-.22,.048,-.97)))); c+=sun*(pow(s,46.)*.36+smoothstep(.9990,.9994,s)*.77);gl_FragColor=vec4(c,1.);}`,
      }),
    )
    this.scene.add(sky, new T.HemisphereLight(0xc6e8ff, 0x485865, 1.21))
    const clouds = new T.Mesh(
      new T.PlaneGeometry(175, 175),
      new T.ShaderMaterial({
        uniforms: { mist: { value: new T.Color(p.mist) }, lava: { value: spec.biome === 'ember' ? 1 : 0 } },
        vertexShader:
          'varying vec3 wp;void main(){vec4 w=modelMatrix*vec4(position,1.);wp=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}',
        fragmentShader: `varying vec3 wp;uniform vec3 mist;uniform float lava;
      float hash(vec2 q){return fract(sin(dot(q,vec2(34.17,91.73)))*28741.13);}
      float noise(vec2 q){vec2 b=floor(q),f=fract(q);f=f*f*(3.-2.*f);return mix(mix(hash(b),hash(b+vec2(1,0)),f.x),mix(hash(b+vec2(0,1)),hash(b+1.),f.x),f.y);}
      void main(){vec2 q=wp.xz*vec2(.17,.27);float cloud=noise(q)*.54+noise(q*2.15)*.29+noise(q*4.1)*.13+noise(q*8.2)*.04;
      float farFog=smoothstep(12.,57.,length(wp.xz));vec3 c=mix(mist*vec3(.34,.52,.65),mist*vec3(1.23,1.30,1.27),smoothstep(.2,.84,cloud));float seams=1.-smoothstep(.018,.085,abs(cloud-.5));vec3 molten=mix(vec3(.23,.026,.012),vec3(2.65,.47,.038),seams);gl_FragColor=vec4(mix(mix(c,molten,lava),mist,farFog),1.);}`,
      }),
    )
    clouds.rotation.x = -Math.PI / 2
    clouds.position.y = -8.7
    this.scene.add(clouds)
    const sun = new T.DirectionalLight(spec.biome === 'frost' ? 0xe5edff : 0xffdda9, 2.78)
    sun.position.set(-7, 12, 5)
    sun.castShadow = true
    sun.shadow.mapSize.set(1024, 1024)
    Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 11, bottom: -10, near: 0.1, far: 35 })
    sun.shadow.normalBias = 0.041
    sun.shadow.bias = -0.00065
    this.scene.add(sun)
    this.shadowLight = sun
    const fill = new T.DirectionalLight(0x86bec5, 0.81)
    fill.position.set(5, 4, -8)
    this.scene.add(fill)
    this.hero = character()
    this.enemy = character(true)
    this.scene.add(this.hero.root, this.enemy.root)
    this.ring = new T.Mesh(
      new T.TorusGeometry(0.79, 0.032, 6, 36),
      new T.MeshBasicMaterial({ color: new T.Color(p.glow).multiplyScalar(2.3) }),
    )
    this.rock = new T.Mesh(
      new T.IcosahedronGeometry(0.32, 0),
      new T.MeshStandardMaterial({ color: p.cliff, flatShading: true }),
    )
    this.groundShadow = new T.Mesh(
      new T.CircleGeometry(0.36, 18),
      new T.MeshBasicMaterial({ color: 0x1e282a, transparent: true, opacity: 0.36, depthWrite: false }),
    )
    this.groundShadow.rotation.x = -Math.PI / 2
    this.playerMarker = new T.Mesh(
      new T.TorusGeometry(0.48, 0.032, 6, 32),
      new T.MeshBasicMaterial({ depthTest: false }),
    )
    this.playerMarker.rotation.x = -Math.PI / 2
    this.playerMarker.renderOrder = 4
    this.scene.add(this.playerMarker)
    this.probeLine = new T.Line(
      new T.BufferGeometry().setFromPoints([v(0, 0, 0), v(0, 1, 0)]),
      new T.LineBasicMaterial({ color: 0xffa452, depthTest: false }),
    )
    this.probeLine.renderOrder = 4
    this.anchors = [0x63ffbc, 0xffa24b].map((color) => {
      const marker = new T.Mesh(
        new T.SphereGeometry(0.055, 8, 6),
        new T.MeshBasicMaterial({ color, wireframe: true, depthTest: false }),
      )
      marker.renderOrder = 5
      this.scene.add(marker)
      return marker
    })
    this.scene.add(this.ring, this.rock, this.groundShadow, this.probeLine, this.grid, this.fixedGrid)
    const m = spec.mechanisms
    if (m) {
      this.keyMeshes = m.keys.map((k) => {
        const mesh = new T.Mesh(
          new T.TorusGeometry(0.18, 0.055, 6, 12),
          new T.MeshStandardMaterial({ color: 0xffcc60, emissive: 0x895f12 }),
        )
        const stem = new T.Mesh(new T.BoxGeometry(0.075, 0.3, 0.075), mesh.material)
        stem.position.y = -0.26
        mesh.add(stem)
        mesh.position.set(k.x, 0.78, k.z)
        this.scene.add(mesh)
        return mesh
      })
      if (m.gate) {
        const gate = new T.Mesh(
          new T.BoxGeometry(6.2, 1.5, 0.25),
          new T.MeshStandardMaterial({ color: 0x916d47, metalness: 0.28, roughness: 0.7 }),
        )
        gate.position.set(m.gate.x, 0.8, m.gate.z)
        this.scene.add(gate)
        this.scenery.occluders.push(sceneryOccluder([gate], true))
        this.gate = gate
      }
      if (m.platform) {
        this.platform = new T.Mesh(
          new T.BoxGeometry(1.68, 0.18, 1.14),
          new T.MeshStandardMaterial({ color: 0x568888, metalness: 0.3, roughness: 0.56 }),
        )
        this.scene.add(this.platform)
      }
    }
    this.occlusion = new PlayerOcclusion(this.scenery.occluders)
    this.renderer.shadowMap.needsUpdate = true
  }
  occlusionProbe() {
    return this.occlusion!.probe()
  }
  setGrid(physics: Physics, fixed = false): void {
    if (fixed && this.alternate) return this.alternate.setGrid(physics, true)
    const layer = fixed ? this.fixedGrid : this.grid
    disposeScene(layer)
    layer.clear()
    const { grid, stuck, goal } = physics
    const cells = new T.InstancedMesh(
      new T.PlaneGeometry(0.205, 0.205),
      new T.MeshBasicMaterial({ color: 0x56ca9b, transparent: true, opacity: 0.31, depthWrite: false }),
      grid.length,
    )
    cells.name = 'reachable'
    const transform = new T.Matrix4().makeRotationX(-Math.PI / 2)
    grid.forEach((p, i) => cells.setMatrixAt(i, transform.setPosition(p.x, 0.14, p.z)))
    layer.add(cells)
    if (goal.path.length > 1) {
      const line = new T.Line(
        new T.BufferGeometry().setFromPoints(goal.path.map((p) => v(p.x, 0.25, p.z))),
        new T.LineBasicMaterial({ color: goal.won ? 0x84ffe0 : 0xff6854, depthTest: false }),
      )
      line.name = 'goal-route'
      line.renderOrder = 4
      layer.add(line)
    }
    if (stuck.length) {
      const m = new T.InstancedMesh(
        new T.BoxGeometry(0.234, 0.045, 0.234),
        new T.MeshBasicMaterial({ color: 0xff6b43, depthTest: false }),
        stuck.length,
      )
      stuck.forEach((p, i) => m.setMatrixAt(i, new T.Matrix4().makeTranslation(p.x, 0.19, p.z)))
      m.renderOrder = 3
      m.name = 'stuck'
      layer.add(m)
    }
  }
  setRepaired(game?: Game) {
    this.repaired = game
    const separate =
      game && game.scene !== this.spec && JSON.stringify(game.scene) !== JSON.stringify(this.spec)
    if (
      this.alternate &&
      (!separate || JSON.stringify(this.alternate.spec) !== JSON.stringify(game!.scene))
    ) {
      this.alternate.dispose()
      this.alternate = undefined
    }
    if (separate) {
      this.alternate ??= new World(this.canvas, game.scene, {
        renderer: this.renderer,
        environment: this.environment,
      })
      this.alternate.repaired = game
    }
  }
  gridEvidence() {
    return [this.grid, this.alternate?.fixedGrid ?? this.fixedGrid].map((layer) => ({
      cells: (layer.getObjectByName('reachable') as T.InstancedMesh | undefined)?.count || 0,
      stuck: (layer.getObjectByName('stuck') as T.InstancedMesh | undefined)?.count || 0,
      route:
        (layer.getObjectByName('goal-route') as T.Line | undefined)?.geometry.getAttribute('position')
          .count || 0,
    }))
  }
  setCamera(i: number) {
    this.pose = i
    this.yaw = 0
    this.zoom = 1
  }
  bind(game: Game) {
    game.rig = this.alternate && game === this.repaired ? this.alternate.hero : this.hero
  }
  orbit(dx: number) {
    this.yaw += dx * 0.009
  }
  dolly(delta: number) {
    this.zoom = Math.max(0.62, Math.min(1.75, this.zoom + delta * 0.0008))
  }
  private sync(s: State, r: Rules, overlays: boolean) {
    this.scenery.canopy.metalness = r.metalness
    this.scenery.canopy.roughness = r.roughness
    this.scenery.canopy.envMapIntensity = r.reflectionGain
    this.shader.uniforms.exposure.value = r.exposure
    this.hero.root.position.set(s.x, s.y + 0.11, s.z)
    this.hero.root.rotation.y = s.facing
    this.hero.mount.position.y = r.socketY
    this.hero.legs.forEach(
      (leg, i) => (leg.rotation.x = s.moving ? Math.sin(s.stride + i * Math.PI) * 0.37 : 0),
    )
    this.hero.shoulder.rotation.x = s.parryTicks
      ? -0.78
      : s.attackTicks
        ? Math.sin(s.attackTicks * 0.23) * -1.2
        : 0
    this.hero.root.updateMatrixWorld(true)
    this.enemy.root.visible = s.enemyHp > 0
    this.enemy.root.position.set(s.enemyX, 0.11, s.enemyZ)
    this.enemy.root.rotation.y = Math.atan2(s.x - s.enemyX, s.z - s.enemyZ)
    this.enemy.mount.position.y = -0.381
    this.groundShadow.position.set(s.x, 0.097, s.z)
    this.scenery.crystal.rotation.y = s.tick * 0.024
    this.scenery.crystal.position.y = 2.47 + Math.sin(s.tick * 0.04) * 0.1
    this.rock.visible = this.spec.rocks && s.rockPhase < 54
    this.rock.position.set(s.rockX, Math.max(0.15, 4 - s.rockPhase * (3.85 / (46 - 2 * s.rockWave))), s.rockZ)
    this.ring.visible = s.parryTicks > 0 || s.attackTicks > 0
    this.ring.position.set(s.x, s.y + 0.93, s.z)
    this.ring.rotation.set(s.attackTicks ? 1.2 : 0.25, s.facing, s.tick * 0.14)
    const fixed = this.repaired?.rules === r
    this.grid.visible = overlays && this.showGrid && !fixed
    this.fixedGrid.visible = overlays && this.showGrid && fixed
    const level = fixed ? this.repaired!.scene : this.spec
    this.keyMeshes.forEach((mesh, i) => {
      mesh.visible = !(s.keyMask & (1 << i))
      mesh.rotation.y = s.tick * 0.035
    })
    if (this.gate) this.gate.visible = !s.gateOpen
    if (this.platform && level.mechanisms?.platform) {
      const deck = platformPosition(level.mechanisms.platform, s.tick)
      this.platform.position.set(deck.x, deck.y - 0.05, deck.z)
    }
    this.playerMarker.visible = overlays && this.spec.id === 'ridge' && (this.showGrid || this.split)
    this.playerMarker.position.set(s.x, 0.17, s.z)
    this.playerMarker.material.color.setHex(r.collision === 'reject-manifold' ? 0xff9f48 : 0x56f2b9)
    this.probeLine.visible = overlays && this.showSocket
    this.anchors.forEach((a) => (a.visible = this.probeLine.visible))
    if (this.probeLine.visible) {
      const a = this.hero.wrist.getWorldPosition(new T.Vector3()),
        b = this.hero.grip.getWorldPosition(new T.Vector3())
      this.anchors[0].position.copy(a)
      this.anchors[1].position.copy(b)
      const points = this.probeLine.geometry.getAttribute('position') as T.BufferAttribute
      points.setXYZ(0, a.x, a.y, a.z)
      points.setXYZ(1, b.x, b.y, b.z)
      points.needsUpdate = true
      this.probeLine.frustumCulled = false
    }
    if (this.lastShadowRules !== this.spec.id) {
      this.lastShadowRules = this.spec.id
      this.renderer.shadowMap.needsUpdate = true
    }
  }
  private view(i: number, s: State, aspect: number, interact: boolean) {
    const wide = Math.min(1.11, Math.max(0.78, aspect / 1.9)),
      close = i === 2 || i === 4 || i === 5
    const target =
      i === 2
        ? v(s.x, s.y + 0.98, s.z)
        : i === 3
          ? v(0, 2.45, -4.3)
          : close
            ? v(s.x, s.y + 0.74, s.z - 0.4)
            : v(0, 0.8, -0.55)
    const offsets = [
      v(8.35, 5.35, 14.65),
      v(3, 12, 8),
      v(1.83, 0.85, 2.13),
      v(-2.7, 0.15, 6.3),
      v(2.5, 2.2, 3.55),
      v(2.5, 2.2, 3.55),
    ]
    const pos = offsets[i].multiplyScalar((interact ? this.zoom : 1) / wide)
    if (i === 2 && this.spec.id === 'bridge') {
      // Stay inside the clear bridge corridor even when a split viewport narrows.
      pos
        .set(1.28, 0.57, 1.75)
        .multiplyScalar(interact ? this.zoom : 1)
        .applyAxisAngle(v(0, 1, 0), s.facing)
      target.add(v(0.2, 0.12, 0.045).applyAxisAngle(v(0, 1, 0), s.facing))
    }
    if (interact) pos.applyAxisAngle(v(0, 1, 0), this.yaw)
    this.camera.position.copy(target).add(pos)
    this.camera.lookAt(target)
    this.camera.aspect = aspect
    this.camera.updateProjectionMatrix()
  }
  private draw(
    s: State,
    r: Rules,
    i: number,
    w: number,
    h: number,
    x: number,
    target: T.WebGLRenderTarget | null,
    interact: boolean,
  ) {
    if (this.alternate && r === this.repaired?.rules) {
      const alt = this.alternate
      alt.yaw = this.yaw
      alt.zoom = this.zoom
      alt.showGrid = this.showGrid
      alt.showSocket = this.showSocket
      alt.split = this.split
      alt.draw(s, r, i, w, h, x, target, interact)
      return
    }
    this.sync(s, r, interact)
    this.view(i, s, w / h, interact)
    if (interact) this.occlusion!.update(this.camera.position, s.x, s.y + 0.11, s.z)
    else this.occlusion!.clear()
    this.hdr.setSize(w, h)
    this.shader.uniforms.texel.value.set(1 / w, 1 / h)
    this.renderer.setScissorTest(false)
    this.renderer.setRenderTarget(this.hdr)
    this.renderer.setViewport(0, 0, w, h)
    this.renderer.render(this.scene, this.camera)
    this.renderer.setRenderTarget(target)
    this.renderer.setViewport(x, 0, w, h)
    this.renderer.setScissor(x, 0, w, h)
    this.renderer.setScissorTest(true)
    this.renderer.render(this.post, this.postCam)
    this.renderer.setScissorTest(false)
  }
  render(s: State, r: Rules, pair?: { state: State; rules: Rules }) {
    this.split = !!pair
    const w = pair ? Math.floor(this.width / 2) : this.width
    this.draw(s, r, this.pose, w, this.height, 0, null, true)
    if (pair) this.draw(pair.state, pair.rules, this.pose, this.width - w, this.height, w, null, true)
  }
  capture(
    game: Game,
    pack?: { initialState: State; actions: { dt: number; input: import('../core/model').Input }[] },
    measureBloom = false,
  ): Capture[] {
    const saved = game.getState(),
      start = pack?.initialState ?? initial(game.scene)
    const shots: Capture[] = []
    try {
      game.reset(start)
      const actions = pack?.actions ?? motionPlan(game)
      for (let i = 0; i < 6; i++) {
        game.reset(start)
        if (i === 5) for (const a of actions.slice(0, 12)) game.step(a.dt || DT, a.input)
        const s = game.getState()
        this.draw(s, game.rules, i, WIDTH, HEIGHT, 0, this.output, false)
        this.renderer.readRenderTargetPixels(this.output, 0, 0, WIDTH, HEIGHT, this.bytes)
        const ctx = this.scratch.getContext('2d')!,
          data = ctx.createImageData(WIDTH, HEIGHT)
        for (let y = 0; y < HEIGHT; y++)
          data.data.set(
            this.bytes.subarray((HEIGHT - 1 - y) * WIDTH * 4, (HEIGHT - y) * WIDTH * 4),
            y * WIDTH * 4,
          )
        const metrics = histogram(data.data, WIDTH, HEIGHT, i, s.tick)
        ctx.putImageData(data, 0, 0)
        const shot: Capture = { ...metrics, image: this.scratch.toDataURL('image/png') }
        if (measureBloom) {
          const world = this.alternate && game === this.repaired ? this.alternate : this
          shot.bloom = world.measureBloom()
        }
        shots.push(shot)
      }
      return shots
    } finally {
      game.reset(saved)
      this.renderer.setRenderTarget(null)
    }
  }
  private measureBloom() {
    const { measureBloom } = this.shader.uniforms
    const { renderer } = this
    measureBloom.value = true
    try {
      renderer.render(this.post, this.postCam)
      renderer.readRenderTargetPixels(renderer.getRenderTarget()!, 0, 0, WIDTH, HEIGHT, this.bytes)
    } finally {
      measureBloom.value = false
    }
    // R and A store the uncapped peak in tenths. G stores the limited peak
    // in tenths and B tracks values the quantized readback could conceal.
    let raw = 0, limited = 0, invalid = 0
    for (let i = 0; i < this.bytes.length; i += 4) {
      raw = Math.max(raw, this.bytes[i] + 256 * this.bytes[i + 3])
      limited = Math.max(limited, this.bytes[i + 1])
      if (this.bytes[i + 2]) invalid++
    }
    return { raw: raw / 10, limited: limited / 10, invalid }
  }
  gpu() {
    const gl = this.renderer.getContext(),
      ext = gl.getExtension('WEBGL_debug_renderer_info')
    return ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER))
  }
  dispose() {
    this.alternate?.dispose()
    this.resizing?.disconnect()
    this.shadowLight.shadow.dispose()
    this.occlusion?.dispose()
    disposeScene(this.scene)
    disposeScene(this.post)
    this.output.dispose()
    this.hdr.dispose()
    if (this.ownsRenderer) {
      this.environment.dispose()
      this.renderer.dispose()
    }
  }
}
