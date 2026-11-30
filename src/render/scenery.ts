import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { random, type SceneSpec } from '../core/model'
import { sceneryOccluder } from './occlusion'

const palettes = {
  jade: {
    top: 0x385b4e,
    light: 0x658267,
    cliff: 0x3d5158,
    shade: 0x20313f,
    stone: 0x79908b,
    pine: 0x1b4841,
    leaf: 0x407866,
    metal: 0xb18548,
    glow: 0x4ff4c0,
    cloth: 0xc85b37,
    sky: 0x324966,
    mist: 0x789da6,
    sun: 0xffdb9a,
  },
  frost: {
    top: 0x99bac4,
    light: 0xbcd4d5,
    cliff: 0x526779,
    shade: 0x304a61,
    stone: 0x91aabf,
    pine: 0x355875,
    leaf: 0x96c7d4,
    metal: 0x899cad,
    glow: 0x75e0ff,
    cloth: 0x9a3c43,
    sky: 0x395479,
    mist: 0xa5bccb,
    sun: 0xeed4b4,
  },
  ember: {
    top: 0x70574d,
    light: 0x876653,
    cliff: 0x59434a,
    shade: 0x332b3a,
    stone: 0x8f7568,
    pine: 0x523b40,
    leaf: 0x805345,
    metal: 0xab7143,
    glow: 0xff8a32,
    cloth: 0xb64029,
    sky: 0x715463,
    mist: 0xd4a385,
    sun: 0xffbd75,
  },
  sand: {
    top: 0xa98356,
    light: 0xc6a56c,
    cliff: 0x826755,
    shade: 0x58494a,
    stone: 0xb49a75,
    pine: 0x596858,
    leaf: 0x828965,
    metal: 0xb1804b,
    glow: 0x89ece4,
    cloth: 0x386b70,
    sky: 0x688b9b,
    mist: 0xdac6a4,
    sun: 0xffdaa1,
  },
}
type Pos = [number, number, number]
export type Palette = typeof palettes.jade
const v = (p: Pos) => new T.Vector3(...p)
const color = (n: number, k = 1) => new T.Color(n).multiplyScalar(k)
export function scenery(scene: T.Scene, spec: SceneSpec, environment: T.Texture) {
  const p = palettes[spec.biome],
    rng = random(spec.seed),
    rand = (min: number, max: number) => min + (max - min) * rng()
  const base = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.87, flatShading: true })
  const canopy = new T.MeshStandardMaterial({ vertexColors: true, flatShading: true, envMap: environment })
  // Diffuse sky illumination comes from the hemisphere light. The local HDR
  // reflection probe contributes glossy radiance only, avoiding double lighting.
  canopy.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_fragment_maps>',
      T.ShaderChunk.lights_fragment_maps.replace('iblIrradiance += getIBLIrradiance( geometryNormal );', ''),
    )
  }
  const light = new T.MeshBasicMaterial({ vertexColors: true })
  type Batches = Map<T.Material, T.BufferGeometry[]>
  const batches: Batches = new Map(),
    matrix = new T.Matrix4()
  const occluders: ReturnType<typeof sceneryOccluder>[] = []
  let group: Batches | undefined
  function meshBatches(parts: Batches) {
    return Array.from(parts, ([mat, geos]) => {
      const mesh = new T.Mesh(mergeGeometries(geos), mat)
      mesh.castShadow = mat !== light
      mesh.receiveShadow = mat !== light
      scene.add(mesh)
      for (const g of geos) g.dispose()
      return mesh
    })
  }
  function sceneryGroup(draw: () => void) {
    group = new Map()
    draw()
    occluders.push(sceneryOccluder(meshBatches(group)))
    group = undefined
  }
  function place(
    g: T.BufferGeometry,
    pos: Pos,
    col: T.Color | number,
    scale: Pos = [1, 1, 1],
    rotation: Pos = [0, 0, 0],
    mat: T.Material = base,
  ) {
    const flat = g.index ? g.toNonIndexed() : g
    if (flat !== g) g.dispose()
    flat.deleteAttribute('uv')
    matrix.compose(v(pos), new T.Quaternion().setFromEuler(new T.Euler(...rotation)), v(scale))
    flat.applyMatrix4(matrix)
    const c = typeof col === 'number' ? color(col) : col,
      count = flat.getAttribute('position').count,
      colors = new Float32Array(count * 3)
    for (let i = 0; i < count; i += 3) {
      const shade = mat === light ? 1 : rand(0.955, 1.045)
      for (let j = i; j < i + 3; j++) colors.set([c.r * shade, c.g * shade, c.b * shade], j * 3)
    }
    flat.setAttribute('color', new T.BufferAttribute(colors, 3))
    const parts = mat === light ? batches : group ?? batches
    if (!parts.has(mat)) parts.set(mat, [])
    parts.get(mat)!.push(flat)
  }
  function box(pos: Pos, size: Pos, c: number | T.Color, rot: Pos = [0, 0, 0], mat = base as T.Material) {
    place(new T.BoxGeometry(...size), pos, c, [1, 1, 1], rot, mat)
  }
  function rock(pos: Pos, size: Pos, c: number | T.Color, material = base, rotation: Pos = [0, 0, 0]) {
    place(new T.IcosahedronGeometry(1, 0), pos, c, size, rotation, material)
  }
  function beam(a: Pos, b: Pos, r1: number, r2: number, c: number, sides = 6) {
    const d = v(b).sub(v(a)),
      q = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), d.clone().normalize()),
      rot = new T.Euler().setFromQuaternion(q)
    place(
      new T.CylinderGeometry(r2, r1, d.length(), sides),
      [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
      c,
      [1, 1, 1],
      [rot.x, rot.y, rot.z],
    )
  }
  function trees(x: number, z: number, scale: number, baseY = 0, glossy = false) {
    const bark = 0x564a3d,
      turn = rand(-0.8, 0.8)
    const pt = (a: number, b: number, c: number): Pos => [
      x + (a * Math.cos(turn) - c * Math.sin(turn)) * scale,
      baseY + b * scale,
      z + (a * Math.sin(turn) + c * Math.cos(turn)) * scale,
    ]
    beam(pt(0, 0, 0), pt(0.12, 0.78, 0), 0.19 * scale, 0.13 * scale, bark)
    beam(pt(0.12, 0.76, 0), pt(-0.18, 1.65, -0.07), 0.13 * scale, 0.073 * scale, bark)
    beam(pt(-0.18, 1.65, -0.07), pt(0.06, 2.28, 0), 0.08 * scale, 0.024 * scale, bark)
    for (const [a, h, c, w] of [
      [-0.76, 1.36, 0.12, 0.77],
      [0.66, 1.56, 0.04, 0.7],
      [-0.48, 1.92, -0.09, 0.63],
      [0.1, 2.23, 0.03, 0.57],
    ]) {
      beam(pt(-0.03, h - 0.45, 0), pt(a, h, c), 0.082 * scale, 0.034 * scale, bark)
      for (let j = 0; j < 3; j++) {
        const leafy = glossy && j < 2 ? canopy : base
        rock(
          pt(a + (j - 1) * w * 0.38, h + rand(-0.035, 0.14), c + rand(-0.13, 0.13)),
          [w * scale, scale * rand(0.22, 0.34), w * scale * 0.79],
          color(j === 1 ? p.leaf : p.pine, rand(0.83, 1.14)),
          leafy,
          [0.04, rand(-3, 3), rand(-0.14, 0.14)],
        )
      }
    }
  }
  function island(
    cx: number,
    cz: number,
    rx: number,
    rz: number,
    top: number,
    depth: number,
    main = false,
    summit = 0,
  ) {
    const n = main ? 44 : 15,
      rim: number[][] = [],
      angles: number[] = []
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 2 * Math.PI,
        k = rand(0.94, 1.06),
        co = Math.cos(a),
        si = Math.sin(a)
      angles.push(a)
      rim.push([
        Math.sign(co) * Math.pow(Math.abs(co), main ? 0.64 : 0.86) * rx * k,
        Math.sign(si) * Math.pow(Math.abs(si), main ? 0.64 : 0.86) * rz * k,
      ])
    }
    const rings = [0, 1, 2, 3].map((level) =>
      rim.map(([x, z]) => {
        const k = level === 0 ? 1 : level === 1 ? 1.035 : level === 2 ? rand(0.78, 1) : rand(0.4, 0.64)
        const y =
          level === 0
            ? top + rand(-0.11, 0.02)
            : level === 1
              ? top - rand(0.22, 0.53)
              : level === 2
                ? top - depth * rand(0.4, 0.65)
                : top - depth * rand(0.9, 1.18)
        return [cx + x * k, y, cz + z * k] as Pos
      }),
    )
    function face(a: Pos, b: Pos, c: Pos, tint: T.Color) {
      const g = new T.BufferGeometry()
      g.setAttribute('position', new T.Float32BufferAttribute([...a, ...b, ...c], 3))
      g.computeVertexNormals()
      place(g, [0, 0, 0], tint)
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      face(
        [cx + summit * 0.12, top + summit, cz - summit * 0.14],
        rings[0][j],
        rings[0][i],
        color(summit ? p.cliff : i % 4 ? p.top : p.light, rand(0.82, 1.08)),
      )
      for (let k = 0; k < 3; k++) {
        const a = rings[k][i],
          b = rings[k][j],
          c = rings[k + 1][i],
          d = rings[k + 1][j],
          tint = k === 0 ? p.light : k === 1 ? p.cliff : p.shade
        face(a, b, c, color(tint, rand(0.73, 1.08)))
        face(b, d, c, color(tint, rand(0.72, 1.09)))
      }
      if (main && i % 3 === 0) {
        const [x, z] = rim[i]
        rock(
          [cx + x * 0.96, top - rand(0.6, 1.7), cz + z * 0.98],
          [rand(0.45, 0.91), rand(0.8, 1.7), rand(0.4, 0.84)],
          color(p.cliff, rand(0.71, 1.06)),
          base,
          [0.1, angles[i], 0.14],
        )
      }
    }
  }
  // Layered karst spires share the world, so their parallax follows the six physical cameras.
  for (let ring = 0; ring < 2; ring++) {
    const count = ring ? 32 : 24
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + rand(-0.07, 0.07),
        rad = (ring ? 49 : 27) + rand(-3, 3),
        x = Math.sin(a) * rad,
        z = Math.cos(a) * rad
      const h = rand(4, ring ? 14 : 10),
        peak = i % 5 === 0 ? 0 : rand(2.5, ring ? 9 : 5.6)
      island(x, z, rand(2.3, 5.2), rand(2.5, 5.2), -11 + h, rand(12, 18), false, peak)
      if (!peak) trees(x, z, rand(0.65, 1.1), -11 + h)
    }
  }
  // A watch pavilion across the ravine gives the navigable island a readable scale.
  const px = -8.8,
    pz = -8.2
  island(px, pz, 2.25, 2.1, 0.17, 9.8)
  box([px, 0.39, pz], [2.25, 0.38, 1.93], p.cliff)
  for (const x of [-0.77, 0.77])
    for (const z of [-0.67, 0.67]) beam([px + x, 0.5, pz + z], [px + x, 2.24, pz + z], 0.078, 0.071, p.cloth)
  for (const h of [2.19, 2.68]) {
    const size = h < 2.5 ? 1.74 : 1.18
    place(new T.ConeGeometry(size, 0.65, 4), [px, h + 0.2, pz], p.shade, [1, 1, 0.95], [0, Math.PI / 4, 0])
    box([px, h - 0.1, pz], [size * 1.42, 0.09, size * 1.4], p.metal)
  }
  beam([px, 2.85, pz], [px, 3.64, pz], 0.09, 0.025, p.metal, 5)
  trees(px - 1.34, pz + 0.32, 0.93, 0.2)
  if (spec.biome === 'frost' || spec.biome === 'ember') {
    island(0, -4.55, 4.6, 3.25, -0.22, 4.4, true)
    island(0, 4.6, 4.5, 3.3, -0.22, 4.7, true)
    box([0, -0.22, 0], [6.55, 0.36, 4.4], p.shade)
    for (let i = -5; i <= 5; i++)
      box([0, -0.008, i * 0.38], [6.5, 0.12, 0.32], color(p.stone, rand(0.72, 1.02)), [
        0,
        rand(-0.014, 0.014),
        0,
      ])
    for (const side of [-1, 1]) {
      for (const z of [-1.9, 0, 1.9]) box([side * 3.2, 0.4, z], [0.16, 0.84, 0.16], p.metal)
      beam([side * 3.2, 0.7, -2], [side * 3.2, 0.7, 2], 0.06, 0.06, p.metal)
    }
  } else island(0, 0, 4.3, 7.15, -0.16, 4.7, true)
  for (let zi = -9; zi <= 10; zi++) {
    for (let xi = -2; xi <= 2; xi++) {
      const x = xi * 0.68 + Math.sin(zi * 0.37) * 0.36 + rand(-0.055, 0.055),
        z = zi * 0.59 + rand(-0.035, 0.035)
      if ((spec.biome === 'frost' || spec.biome === 'ember') && Math.abs(z) < 1.85) continue
      const g = new T.CylinderGeometry(1, 1.06, rand(0.1, 0.17), 5 + Math.floor(rng() * 3))
      place(
        g,
        [x, -0.035, z],
        color(p.stone, rand(0.62, 1.13)),
        [rand(0.42, 0.52), 1, rand(0.33, 0.42)],
        [0, rand(0, 6), 0],
      )
    }
  }
  const green = spec.biome === 'jade'
  for (let i = 0; i < 118; i++) {
    const x = (rng() < 0.5 ? -1 : 1) * rand(1.9, 3.94),
      z = rand(-6.35, 6.35)
    if ((Math.abs(z) > 5.6 && Math.abs(x) > 3) || (Math.abs(z) < 2 && !green && spec.biome !== 'sand'))
      continue
    const s = rand(0.1, 0.55)
    rock([x, -0.07, z], [s * 1.3, s * 0.78, s], color(i % 4 ? p.cliff : p.light, rand(0.8, 1.15)), base, [
      0,
      rand(0, 6),
      rand(-0.2, 0.2),
    ])
    if (i % 2 === 0)
      for (let j = 0; j < 4; j++) {
        const a = rand(-0.55, 0.55)
        place(
          new T.ConeGeometry(0.035, 0.19 + Math.abs(a) * 0.2, 3),
          [x + j * 0.044, 0.065, z + rand(-0.06, 0.06)],
          color(p.leaf, rand(0.8, 1.3)),
          [1, 1, 1],
          [a, 0, a * 0.8],
        )
      }
  }
  for (const [x, z, s] of [
    [-3.1, -3.2, 1.8],
    [-3.45, -4.95, 1.25],
    [3.4, -3.8, 1.22],
    [3.35, 2.65, 1.09],
    [-3.35, 3.6, 0.76],
    [-2.87, 5.2, 0.62],
  ])
    sceneryGroup(() => trees(x, z, s, 0, green && (z === -3.2 || z === 2.65)))
  function pillar(x: number, z: number, h: number, w: number) {
    box([x, 0.12, z], [w * 1.55, 0.25, w * 1.5], p.shade)
    box([x, 0.28, z], [w * 1.32, 0.14, w * 1.32], p.stone)
    place(
      new T.CylinderGeometry(w * 0.54, w * 0.67, h, 5),
      [x, 0.32 + h / 2, z],
      color(p.stone, 0.89),
      [1, 1, 1],
      [0, Math.PI * 0.24, 0],
    )
    for (const t of [0.08, 0.74, 0.89])
      box([x, 0.32 + h * t, z], [w * 1.04, 0.11, w * 1.04], t === 0.74 ? p.metal : p.cliff)
    box([x, h + 0.37, z], [w * 1.3, 0.17, w * 1.25], p.stone)
  }
  for (const b of spec.blocks)
    sceneryGroup(() => {
      if (b.kind === 'rail') {
        for (const z of [b.z - b.d / 2, b.z, b.z + b.d / 2])
          box([b.x, b.h * 0.5, z], [b.w + 0.06, b.h, 0.23], p.shade)
        for (const y of [0.27, 0.67]) box([b.x, y, b.z], [b.w, 0.095, b.d], p.metal)
      } else if (b.kind === 'stele') {
        box([b.x, b.h * 0.5, b.z], [b.w, b.h, b.d], p.cliff)
        box([b.x, b.h, b.z], [b.w * 1.2, 0.13, b.d * 1.05], p.stone)
        for (let j = 0; j < 4; j++)
          box([b.x, b.h * 0.76 - j * 0.15, b.z + b.d * 0.51], [0.13, 0.055, 0.035], p.metal)
      } else pillar(b.x, b.z, b.h, b.w * 1.38)
    })
  // An interrupted stone moon gate is the finish marker in every generated level.
  const gx = spec.goal.x,
    gz = spec.goal.z
  for (const side of [-1, 1])
    sceneryGroup(() => {
      pillar(gx + side * 1.72, gz, 1.55, 0.92)
      for (let j = 0; j < 3; j++)
        box(
          [gx + side * 1.58, j * 0.16, gz + 0.33 - j * 0.2],
          [1.17, 0.18, 1.6 - j * 0.22],
          color(p.stone, 1 - j * 0.07),
        )
    })
  const gy = 2.47
  sceneryGroup(() => {
    for (let i = 0; i < 19; i++) {
      const a = (i / 19) * Math.PI * 2 + 0.022,
        arc = (Math.PI * 2) / 19 - 0.036
      place(
        new T.TorusGeometry(1.97, 0.27, 5, 4, arc),
        [gx, gy, gz],
        color(i % 5 === 0 ? p.metal : p.stone, rand(0.8, 1.13)),
        [1, 1, 1],
        [0, 0, a],
      )
      const t = a + arc * 0.52,
        x = gx + Math.cos(t) * 1.96,
        y = gy + Math.sin(t) * 1.96
      box([x, y, gz + 0.241], [0.06, 0.16, 0.06], p.metal, [0, 0, t - Math.PI / 2])
    }
    place(new T.TorusGeometry(2.08, 0.038, 5, 60), [gx, gy, gz + 0.25], p.metal)
  })
  place(
    new T.TorusGeometry(1.71, 0.032, 5, 60),
    [gx, gy, gz + 0.08],
    color(p.glow, 1.45),
    [1, 1, 1],
    [0, 0, 0],
    light,
  )
  for (const side of [-1, 1]) {
    const x = gx + side * 2.62,
      z = gz + 0.28,
      h = side > 0 ? 4.13 : 3.36
    beam([x, -0.08, z], [x, h, z], 0.063, 0.048, p.metal)
    beam([x - 0.04, h - 0.14, z], [x + side * 0.95, h - 0.12, z], 0.041, 0.041, p.metal)
    const pts = [
      0,
      0,
      0,
      side * 0.79,
      -0.04,
      0.085,
      side * 0.74,
      -1.17,
      0.16,
      side * 0.74,
      -1.17,
      0.16,
      side * 0.43,
      -0.96,
      0.11,
      0,
      0,
      0,
      0,
      0,
      0,
      side * 0.43,
      -0.96,
      0.11,
      side * 0.1,
      -1.44,
      0.18,
    ]
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(pts, 3))
    g.computeVertexNormals()
    const backside = g.clone()
    backside.scale(1, 1, -1)
    place(g, [x, h - 0.17, z], p.cloth)
    place(backside, [x, h - 0.17, z + 0.02], p.cloth)
    for (let j = 0; j < 2; j++)
      box([x + side * 0.38, h - 0.48 - j * 0.14, z + 0.16], [0.25, 0.035, 0.035], p.metal, [
        0,
        0,
        side * 0.28,
      ])
  }
  for (const [x, z] of [
    [-1.83, -2.5],
    [1.82, -2.55],
    [-2.42, 3.78],
  ]) {
    pillar(x, z, 0.48, 0.44)
    place(new T.CylinderGeometry(0.29, 0.15, 0.19, 6), [x, 0.99, z], p.metal)
    for (let j = 0; j < 4; j++)
      rock(
        [x + rand(-0.11, 0.11), 1.22 + j * 0.07, z + rand(-0.11, 0.11)],
        [0.13 - j * 0.017, 0.27 - j * 0.026, 0.13 - j * 0.017],
        color(j % 2 ? 0xff8a26 : 0xffc359, 1.45),
        base,
        [0, rng() * 6, -0.12],
      )
    const torch = new T.PointLight(0xffa052, 4.2, 4, 2)
    torch.position.set(x, 1.45, z)
    scene.add(torch)
  }
  for (const h of spec.hazards) {
    place(new T.CylinderGeometry(0.7, 0.76, 0.05, 10), [h.x, 0.086, h.z], p.shade)
    for (let i = 0; i < 9; i++) {
      const a = (i * Math.PI * 2) / 9
      box(
        [h.x + Math.cos(a) * 0.47, 0.12, h.z + Math.sin(a) * 0.47],
        [0.18, 0.025, 0.042],
        color(p.glow, 1.6),
        [0, -a, 0],
        light,
      )
    }
  }
  meshBatches(batches)
  const crystal = new T.Mesh(
    new T.OctahedronGeometry(0.34),
    new T.MeshStandardMaterial({
      color: p.glow,
      emissive: p.glow,
      emissiveIntensity: 0.65,
      metalness: 0.26,
      roughness: 0.38,
      flatShading: true,
    }),
  )
  crystal.position.set(gx, gy, gz)
  crystal.scale.set(0.76, 1.85, 0.76)
  scene.add(crystal)
  return { palette: p, canopy, crystal, occluders }
}
