import {
  BufferGeometry, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group, InstancedMesh, Mesh,
  MeshBasicMaterial, Object3D, Vector3,
} from 'three'
import type { TopologyMesh, Vec3 } from '../core/fullerene'
import type { CarbonFrame } from './carbonFrame'

/** Dimension strokes have a world-space width so the red vector stays legible on high-DPI canvases. */
function annotation(mesh: TopologyMesh) {
  const triangles: number[] = []
  const point = (x: number, y: number) => triangles.push(x, y, .008)
  function stroke(x: number, y: number, u: number, v: number, width = .006) {
    const length = Math.hypot(u - x, v - y)
    if (!length) return
    const dx = .5 * width * (y - v) / length, dy = .5 * width * (u - x) / length
    point(x + dx, y + dy); point(x - dx, y - dy); point(u + dx, v + dy)
    point(u + dx, v + dy); point(x - dx, y - dy); point(u - dx, v - dy)
  }
  function head(a: Vec3, b: Vec3) {
    const len = Math.hypot(b.x - a.x, b.y - a.y)
    const x = (b.x - a.x) / len, y = (b.y - a.y) / len
    point(b.x, b.y)
    point(b.x - x * .064 - y * .024, b.y - y * .064 + x * .024)
    point(b.x - x * .064 + y * .024, b.y - y * .064 - x * .024)
  }
  if (mesh.chiralVector) {
    const [a, b] = mesh.chiralVector, mid = (a.x + b.x) / 2, y = a.y
    stroke(a.x, y, mid - .077, y)
    stroke(mid + .077, y, b.x - .04, y)
    stroke(a.x, y - .029, a.x, y + .029)
    for (let i = 1; i < 8; i++) {
      if (i === 4) continue
      const x = a.x + i * (b.x - a.x) / 8
      stroke(x, y, x, y + .017, .0035)
    }
    head(a, b)
    // Etched C with a subscript h, drawn in the same plane and at the same weight as the dimension.
    const cx = mid - .012, cy = y + .008
    for (let i = 0; i < 16; i++) {
      const t = .22 * Math.PI + i * 1.56 * Math.PI / 16, u = t + 1.56 * Math.PI / 16
      stroke(cx + .026 * Math.cos(t), cy + .036 * Math.sin(t), cx + .026 * Math.cos(u), cy + .036 * Math.sin(u), .0075)
    }
    stroke(mid + .022, y + .001, mid + .022, y - .036, .005)
    stroke(mid + .022, y - .019, mid + .030, y - .013, .005)
    stroke(mid + .030, y - .013, mid + .041, y - .017, .005)
    stroke(mid + .041, y - .017, mid + .041, y - .036, .005)
  }
  for (const [a, b] of mesh.gluingArrows ?? []) {
    stroke(a.x, a.y, b.x, b.y)
    stroke(a.x - .022, a.y, a.x + .022, a.y)
    head(a, b)
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(triangles, 3))
  return geometry
}

export class UnrollGuides {
  readonly group = new Group()
  private readonly edges: [number, number][]
  private readonly seam: InstancedMesh<CylinderGeometry, MeshBasicMaterial>
  private readonly measure: Mesh<BufferGeometry, MeshBasicMaterial>
  private readonly transform = new Object3D()
  private readonly direction = new Vector3()
  private readonly up = new Vector3(0, 1, 0)

  constructor(mesh: TopologyMesh, private readonly frame: CarbonFrame) {
    this.edges = mesh.seamEdges!.map(([p, q]) => [frame.flatIndices.get(p)!, frame.flatIndices.get(q)!])
    const material = (color: string) => new MeshBasicMaterial({
      color, transparent: true, depthTest: false, depthWrite: false, side: DoubleSide, toneMapped: false,
    })
    this.seam = new InstancedMesh(new CylinderGeometry(1, 1, 1, 7), material('#e99377'), this.edges.length)
    this.measure = new Mesh(annotation(mesh), material('#ff554c'))
    this.seam.name = 'periodic-cut'
    this.measure.name = mesh.chiralVector ? 'chiral-vector' : 'opposite-gluing-arrows'
    this.seam.renderOrder = 6
    this.measure.renderOrder = 7
    this.group.add(this.seam, this.measure)
    this.group.visible = false
  }

  update(t: number) {
    this.group.visible = t > .42
    if (!this.group.visible) return
    this.seam.material.opacity = Math.min(1, (t - .42) / .40) * .92
    this.measure.material.opacity = Math.max(0, Math.min(1, (t - .73) / .22))
    this.edges.forEach(([a, b], i) => {
      const p = this.frame.points[a], q = this.frame.points[b], transform = this.transform
      transform.position.addVectors(p, q).multiplyScalar(.5)
      transform.scale.set(.0058, p.distanceTo(q), .0058)
      transform.quaternion.setFromUnitVectors(this.up, this.direction.subVectors(q, p).normalize())
      transform.updateMatrix()
      this.seam.setMatrixAt(i, transform.matrix)
    })
    this.seam.instanceMatrix.needsUpdate = true
    this.seam.boundingSphere = null
  }
}
