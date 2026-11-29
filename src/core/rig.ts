import { Bone, Group, Object3D, Vector3 } from 'three'
export function createRig() {
  const root = new Group(),
    shoulder = new Bone(),
    wrist = new Bone()
  shoulder.name = 'RightShoulder'
  shoulder.position.set(0.22, 1.05, 0)
  wrist.name = 'RightHand'
  wrist.position.set(0.16, -0.24, 0.1)
  const mount = new Group(),
    grip = new Object3D()
  grip.name = 'GripAnchor'
  grip.position.set(0.031, 0.381, 0)
  root.add(shoulder)
  shoulder.add(wrist)
  wrist.add(mount)
  mount.add(grip)
  return { root, shoulder, wrist, mount, grip }
}
export function gripDistance(rig: ReturnType<typeof createRig>, socketY: number) {
  rig.mount.position.y = socketY
  rig.root.updateMatrixWorld(true)
  const wrist = rig.wrist.getWorldPosition(new Vector3()),
    grip = rig.grip.getWorldPosition(new Vector3())
  return {
    meters: wrist.distanceTo(grip),
    localOffsetY: rig.grip.position.y,
    wrist: wrist.toArray(),
    grip: grip.toArray(),
  }
}
