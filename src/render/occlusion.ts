import * as T from 'three'

export const occlusionOpacity = 0.3

export function sceneryOccluder(meshes: T.Mesh<T.BufferGeometry, T.Material>[], dynamic = false) {
  const layers = meshes.map((mesh) => {
    const solid = mesh.material
    const fade = solid.clone()
    fade.onBeforeCompile = solid.onBeforeCompile
    fade.opacity = occlusionOpacity
    fade.transparent = true
    fade.depthWrite = false
    mesh.geometry.computeBoundingBox()
    return { mesh, solid, fade }
  })
  const bounds = new T.Box3()
  const layerBounds = new T.Box3()
  const entry = new T.Vector3()
  function updateBounds() {
    bounds.makeEmpty()
    for (const { mesh } of layers) {
      mesh.updateWorldMatrix(true, false)
      if (mesh.visible) bounds.union(layerBounds.copy(mesh.geometry.boundingBox!).applyMatrix4(mesh.matrixWorld))
    }
  }
  updateBounds()
  return {
    meshes,
    blocks(rays: T.Raycaster[], hits: T.Intersection[]) {
      if (dynamic) updateBounds()
      return rays.some((ray) => {
        if (!ray.ray.intersectBox(bounds, entry) ||
            (!bounds.containsPoint(ray.ray.origin) && entry.distanceTo(ray.ray.origin) >= ray.far))
          return false
        return layers.some(({ mesh }) => {
          if (!mesh.visible) return false
          hits.length = 0
          mesh.raycast(ray, hits)
          return hits.length > 0
        })
      })
    },
    setFaded(faded: boolean) {
      for (const { mesh, solid, fade } of layers) {
        if (faded && solid instanceof T.MeshStandardMaterial && fade instanceof T.MeshStandardMaterial) {
          fade.metalness = solid.metalness
          fade.roughness = solid.roughness
          fade.envMapIntensity = solid.envMapIntensity
        }
        mesh.material = faded ? fade : solid
      }
    },
    dispose() {
      for (const { mesh, solid, fade } of layers) {
        mesh.material = solid
        fade.dispose()
      }
    },
  }
}

type Occluder = ReturnType<typeof sceneryOccluder>

export class PlayerOcclusion {
  private rays = [new T.Raycaster(), new T.Raycaster(), new T.Raycaster()]
  private hits: T.Intersection[] = []
  private targets = [new T.Vector3(), new T.Vector3(), new T.Vector3()]
  private faded = new Set<Occluder>()

  constructor(private occluders: Occluder[]) {}

  update(camera: T.Vector3, x: number, y: number, z: number) {
    this.targets.forEach((target, i) => target.set(x, y + 0.48 + i * 0.44, z))
    this.trace(camera, this.targets)
  }

  private trace(camera: T.Vector3, targets: T.Vector3[]) {
    const rays = this.rays.slice(0, targets.length)
    for (let i = 0; i < rays.length; i++) {
      const ray = rays[i]
      ray.ray.origin.copy(camera)
      ray.ray.direction.subVectors(targets[i], camera)
      ray.far = ray.ray.direction.length()
      ray.ray.direction.normalize()
    }
    for (const occluder of this.occluders) {
      const blocked = occluder.blocks(rays, this.hits)
      if (blocked === this.faded.has(occluder)) continue
      occluder.setFaded(blocked)
      if (blocked) this.faded.add(occluder)
      else this.faded.delete(occluder)
    }
    this.hits.length = 0
  }

  clear() {
    for (const occluder of this.faded) occluder.setFaded(false)
    this.faded.clear()
  }

  probe() {
    this.clear()
    // Cast through an actual foreground tree face along its outward normal,
    // then move the target ahead of that same face to exercise restoration.
    const tree = this.occluders[0]
    const mesh = tree.meshes[0]
    const vertices = mesh.geometry.getAttribute('position')
    const a = new T.Vector3().fromBufferAttribute(vertices, 0)
    const b = new T.Vector3().fromBufferAttribute(vertices, 1)
    const c = new T.Vector3().fromBufferAttribute(vertices, 2)
    const face = a.clone().add(b).add(c).multiplyScalar(1 / 3)
    const normal = b.sub(a).cross(c.sub(a)).normalize()
    const camera = face.clone().addScaledVector(normal, 0.35)
    const solid = mesh.material
    try {
      this.trace(camera, [face.clone().addScaledVector(normal, -0.04)])
      const { opacity, transparent, depthWrite } = mesh.material
      this.trace(camera, [camera.clone().lerp(face, 0.12)])
      const restored = tree.meshes.every(({ material }) => material.opacity === 1 && !material.transparent)
      return {
        opacity,
        restored,
        passed: opacity === occlusionOpacity && transparent && !depthWrite && restored && mesh.material === solid,
      }
    } finally {
      this.clear()
    }
  }

  dispose() {
    this.clear()
    for (const occluder of this.occluders) occluder.dispose()
  }
}
