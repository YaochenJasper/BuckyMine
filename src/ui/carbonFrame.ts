import { InstancedMesh, Object3D, Vector3 } from 'three'
import type { Ring, TopologyMesh, Vec3 } from '../core/fullerene'

const tau = 2 * Math.PI
const edgeKey = (a: number, b: number) => a < b ? `${a}:${b}` : `${b}:${a}`
const up = new Vector3(0, 1, 0)

/** Preserve physical bond lengths in the catalog while presenting large unit cells at the same specimen scale. */
export function displayMesh(mesh: TopologyMesh): TopologyMesh {
  if (mesh.meta.id !== 'biphenylene') return mesh
  const scale = 1.23 / Math.max(...mesh.atoms.map(p => Math.hypot(p.x, p.y, p.z)))
  const shrink = (p: Vec3) => new Vector3(p.x * scale, p.y * scale, p.z * scale)
  const points = new Map(mesh.atoms.map(p => [p, shrink(p)]))
  return { ...mesh, atoms: [...points.values()], edges: mesh.edges.map(([a, b]) => [points.get(a)!, points.get(b)!]),
    faces: mesh.faces.map(f => ({ ...f, center: shrink(f.center), vertices: f.vertices.map(p => points.get(p)!) })) }
}

/** Shared drawing vertices belong to the cut sheet. At zero development the duplicate banks coincide exactly. */
export class CarbonFrame {
  readonly faces: Ring[]
  readonly points: Vector3[]
  readonly bonds: [number, number][]
  readonly owners: number[][]
  readonly flatIndices = new Map<Vec3, number>()
  private readonly source: Vec3[]
  private readonly flat: Vec3[]
  private readonly transform = new Object3D()
  private readonly axis = new Vector3()
  fraction = 0

  constructor(private readonly mesh: TopologyMesh) {
    this.source = [...mesh.atoms]
    this.flat = [...(mesh.flatAtoms ?? [])]
    this.flat.forEach((p, i) => this.flatIndices.set(p, i))
    const atomIds = new Map(mesh.atoms.map((p, i) => [p, i]))
    const logicalBonds = new Map(mesh.edges.map(([a, b], i) => [edgeKey(atomIds.get(a)!, atomIds.get(b)!), i]))
    const drawnBonds = new Set<string>()
    this.bonds = new Array(mesh.edges.length)
    this.owners = mesh.edges.map(() => [])
    const corners = mesh.faces.map((face, id) => face.vertices.map((source, i) => {
      const flat = mesh.flatFaces?.[id].vertices[i]
      if (!flat) return atomIds.get(source)!
      const first = this.flatIndices.get(flat)
      if (first !== undefined) return first
      const index = this.source.push(source) - 1
      this.flat.push(flat)
      this.flatIndices.set(flat, index)
      return index
    }))
    mesh.faces.forEach((face, id) => corners[id].forEach((a, i, ring) => {
      const j = (i + 1) % ring.length, b = ring[j]
      const logical = logicalBonds.get(edgeKey(atomIds.get(face.vertices[i])!, atomIds.get(face.vertices[j])!))!
      this.owners[logical].push(id)
      const drawn = edgeKey(a, b)
      if (drawnBonds.has(drawn)) return
      drawnBonds.add(drawn)
      if (!this.bonds[logical]) this.bonds[logical] = [a, b]
      else { this.bonds.push([a, b]); this.owners.push(this.owners[logical]) }
    }))
    this.points = this.source.map(p => new Vector3().copy(p))
    this.faces = mesh.unroll ? mesh.faces.map((face, id) => ({
      ...face, center: new Vector3().copy(face.center), normal: new Vector3().copy(face.normal),
      vertices: corners[id].map(i => this.points[i]),
    })) : mesh.faces
  }

  vertexNormals() {
    const normals = new Map<Vec3, Vector3[]>()
    const faces = this.mesh.unroll && this.fraction === 0 ? this.mesh.faces : this.faces
    for (const face of faces) {
      const normal = new Vector3().copy(face.normal)
      for (const p of face.vertices) {
        const list = normals.get(p)
        if (list) list.push(normal)
        else normals.set(p, [normal])
      }
    }
    if (faces !== this.faces) this.points.forEach((p, i) => normals.set(p, normals.get(this.source[i])!))
    return normals
  }

  setFraction(t: number) {
    const development = this.mesh.unroll
    if (!development || this.fraction === t) return false
    this.fraction = t
    const { radius, periodStartX, periodWidth } = development
    const twisted = this.mesh.meta.surface === 'mobius', sign = twisted ? -1 : 1
    const midX = periodStartX + periodWidth / 2
    const curvature = 1 - t
    const arcRadius = t === 1 ? 0 : (curvature * tau * radius + t * periodWidth) / (tau * curvature)
    const angle = t * Math.PI / 2, sin = Math.sin(angle), cos = Math.cos(angle)
    this.points.forEach((p, i) => {
      const source = this.source[i], flat = this.flat[i]
      if (t === 0 || t === 1) { p.copy(t ? flat : source); return }
      const phi = tau * (flat.x - midX) / periodWidth, bend = curvature * phi
      // Integrate the rotating unit tangent over this arc; sin² is stable as the radius tends to infinity.
      let tangent = arcRadius * Math.sin(bend)
      let radial = curvature * radius - 2 * arcRadius * Math.sin(bend / 2) ** 2
      let y = curvature * source.y + t * flat.y
      if (twisted) {
        const initialTwist = (Math.PI + phi) / 2
        const width = (Math.hypot(source.x, source.z) - radius) * Math.cos(initialTwist)
          + source.y * Math.sin(initialTwist)
        const stripWidth = curvature * width + t * flat.y
        const twist = (Math.PI + bend) / 2
        const across = stripWidth * Math.cos(twist)
        tangent += across * Math.sin(bend)
        radial += across * Math.cos(bend)
        y = stripWidth * Math.sin(twist)
      }
      p.set(tangent * sin - radial * cos + t * midX, y, sign * (tangent * cos + radial * sin))
    })
    this.faces.forEach((face, id) => {
      const center = face.center as Vector3, normal = face.normal as Vector3
      if (t === 0 || t === 1) {
        const end = t ? this.mesh.flatFaces![id] : this.mesh.faces[id]
        center.copy(end.center); normal.copy(end.normal)
        return
      }
      center.set(0, 0, 0); normal.set(0, 0, 0)
      face.vertices.forEach((p, i, vertices) => {
        const q = vertices[(i + 1) % vertices.length]
        center.add(p)
        normal.x += (p.y - q.y) * (p.z + q.z)
        normal.y += (p.z - q.z) * (p.x + q.x)
        normal.z += (p.x - q.x) * (p.y + q.y)
      })
      center.divideScalar(face.vertices.length)
      normal.normalize()
    })
    return true
  }

  writeInstances(atoms: InstancedMesh, bonds: InstancedMesh) {
    const small = this.mesh.meta.id === 'c60', frameScale = this.mesh.meta.surface === 'sphere' ? 1.005 : 1
    const radius = small ? .0062 : .0044, transform = this.transform
    atoms.count = this.fraction ? this.points.length : this.mesh.atoms.length
    bonds.count = this.fraction ? this.bonds.length : this.mesh.edges.length
    transform.quaternion.identity()
    transform.scale.setScalar(small ? .019 : .0115)
    for (let i = 0; i < atoms.count; i++) {
      transform.position.copy(this.points[i]).multiplyScalar(frameScale)
      transform.updateMatrix()
      atoms.setMatrixAt(i, transform.matrix)
    }
    for (let i = 0; i < bonds.count; i++) {
      const [a, b] = this.bonds[i], p = this.points[a], q = this.points[b]
      transform.position.addVectors(p, q).multiplyScalar(.5 * frameScale)
      transform.scale.set(radius, p.distanceTo(q) * frameScale, radius)
      transform.quaternion.setFromUnitVectors(up, this.axis.subVectors(q, p).normalize())
      transform.updateMatrix()
      bonds.setMatrixAt(i, transform.matrix)
    }
    for (const mesh of [atoms, bonds]) {
      mesh.instanceMatrix.needsUpdate = true
      mesh.boundingSphere = null
    }
  }
}
