import type { TopologyMesh, Vec3 } from './fullerene'
import { add, cross, dot, scale, sub, vec } from './ringMesh'

const minAtomDistance = .02
const minEdgeLength = .03
const minFaceArea = 1e-4
const maxCornerCos = Math.cos(10 * Math.PI / 180)
const minDihedralCos = Math.cos(135 * Math.PI / 180)
const roundoff = 64 * Number.EPSILON
const axes = ['x', 'y', 'z'] as const
type Axis = typeof axes[number]
type Triple<T> = [T, T, T]
interface Bounds { min: Vec3; max: Vec3 }
interface Triangle extends Bounds {
  points: Triple<Vec3>
  // Each center gets its own logical ID, followed by the directed ring bond.
  ids: Triple<number>
  normal: Vec3
  face: number
  tolerance: number
}

const length = (v: Vec3) => Math.hypot(v.x, v.y, v.z)
const finite = (v: Vec3) => Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)
const edgeKey = (a: number, b: number) => a < b ? `${a}:${b}` : `${b}:${a}`

function bounds(points: readonly Vec3[]): Bounds {
  const min = { ...points[0] }, max = { ...points[0] }
  for (const p of points) {
    for (const axis of axes) {
      min[axis] = Math.min(min[axis], p[axis])
      max[axis] = Math.max(max[axis], p[axis])
    }
  }
  return { min, max }
}

function dominantAxis(v: Vec3): Axis {
  const x = Math.abs(v.x), y = Math.abs(v.y), z = Math.abs(v.z)
  if (x >= y && x >= z) return 'x'
  return y >= z ? 'y' : 'z'
}

function mean(points: Vec3[]) {
  const origin = points[0]
  let sum = vec(0, 0, 0)
  for (const p of points) sum = add(sum, sub(p, origin))
  return add(origin, scale(sum, 1 / points.length))
}

function checkAtomSpacing(atoms: Vec3[], axis: Axis) {
  const ordered = atoms.map((p, id) => ({ p, id })).sort((a, b) => a.p[axis] - b.p[axis])
  for (let i = 0; i < ordered.length; i++) {
    const a = ordered[i]
    for (let j = i + 1; j < ordered.length; j++) {
      const b = ordered[j]
      if (b.p[axis] - a.p[axis] > minAtomDistance) break
      const delta = sub(a.p, b.p)
      if (dot(delta, delta) <= minAtomDistance ** 2) throw new Error(`Atoms ${a.id} and ${b.id} are too close`)
    }
  }
}

type Point2 = [number, number]
function project(p: Vec3, drop: Axis): Point2 {
  if (drop === 'x') return [p.y, p.z]
  return drop === 'y' ? [p.z, p.x] : [p.x, p.y]
}
const orient2 = (a: Point2, b: Point2, p: Point2) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])

// For coplanar convex triangles a separating axis is perpendicular to an edge
// of one of them. Strict separation leaves shared boundary points as contacts.
function hasSeparatingEdge(a: Point2[], b: Point2[], epsilon: number) {
  const winding = Math.sign(orient2(a[0], a[1], a[2]))
  return a.some((p, i) => {
    const q = a[(i + 1) % 3], tolerance = epsilon * Math.hypot(q[0] - p[0], q[1] - p[1])
    return b.every(v => winding * orient2(p, q, v) < -tolerance)
  })
}

function planeDistances(points: Triple<Vec3>, plane: Triangle, epsilon: number) {
  return points.map(p => {
    const d = dot(plane.normal, sub(p, plane.points[0]))
    return Math.abs(d) <= epsilon ? 0 : d
  })
}
const strictlyOnOneSide = (d: number[]) => d.every(x => x > 0) || d.every(x => x < 0)

// The triangle's cut by the opposite plane is a closed interval on their
// common line. Its dominant coordinate orders that interval without dividing
// by the possibly very small angle between nearly parallel planes.
function cutInterval(points: Triple<Vec3>, distances: number[], axis: Axis, origin: number): [number, number] {
  let low = Infinity, high = -Infinity
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3, d = distances[i], e = distances[j]
    let cut = points[i][axis] - origin
    if (d !== 0) {
      if (e === 0 || (d > 0) === (e > 0)) continue
      cut += d / (d - e) * (points[j][axis] - points[i][axis])
    }
    low = Math.min(low, cut)
    high = Math.max(high, cut)
  }
  return [low, high]
}

// Möller's plane-sidedness and interval test, with closed intervals for contact.
function intersects(a: Triangle, b: Triangle, epsilon: number) {
  const da = planeDistances(a.points, b, epsilon)
  if (strictlyOnOneSide(da)) return false
  const db = planeDistances(b.points, a, epsilon)
  if (strictlyOnOneSide(db)) return false
  if (da.every(d => d === 0) && db.every(d => d === 0)) {
    const drop = dominantAxis(a.normal)
    const first = a.points.map(p => project(p, drop)), second = b.points.map(p => project(p, drop))
    return !hasSeparatingEdge(first, second, epsilon) && !hasSeparatingEdge(second, first, epsilon)
  }
  const axis = dominantAxis(cross(a.normal, b.normal)), origin = a.points[0][axis]
  const [a0, a1] = cutInterval(a.points, da, axis, origin), [b0, b1] = cutInterval(b.points, db, axis, origin)
  return a0 <= b1 + epsilon && b0 <= a1 + epsilon
}

function checkIntersections(triangles: Triangle[], axis: Axis) {
  triangles.sort((a, b) => a.min[axis] - b.min[axis])
  const otherAxes = axes.filter(k => k !== axis)
  const sweepTolerance = triangles.reduce((value, t) => Math.max(value, t.tolerance), 0)
  let tests = 0
  for (let i = 0; i < triangles.length; i++) {
    const a = triangles[i]
    for (let j = i + 1; j < triangles.length; j++) {
      const b = triangles[j]
      const gap = b.min[axis] - a.max[axis]
      if (gap > sweepTolerance) break
      const epsilon = Math.max(a.tolerance, b.tolerance)
      if (gap > epsilon || otherAxes.some(k => b.min[k] - a.max[k] > epsilon || a.min[k] - b.max[k] > epsilon)) continue
      if (a.ids.some(id => b.ids.includes(id))) continue
      tests++
      if (intersects(a, b, epsilon)) throw new Error(`Nonincident triangles intersect in faces ${a.face} and ${b.face}`)
    }
  }
  return tests
}

/** Validate the same centroid fans and normals used by the renderer. Atom identities come from the bond graph. */
export function assertPlayableEmbedding(mesh: TopologyMesh) {
  const { atoms, faces } = mesh
  if (!atoms.length || !faces.length) throw new Error('An embedding needs atoms and faces')
  for (const [id, p] of atoms.entries()) if (!finite(p)) throw new Error(`Atom ${id} has invalid coordinates`)
  const { min, max } = bounds(atoms), extent = sub(max, min), axis = dominantAxis(extent)
  checkAtomSpacing(atoms, axis)
  const atomIds = new Map(atoms.map((p, id) => [p, id]))
  function atomId(p: Vec3) {
    const id = atomIds.get(p)
    if (id === undefined) throw new Error('A face or edge references an unknown atom')
    return id
  }
  const owners = new Map<string, Triangle[]>()
  const outgoing = atoms.map(() => [] as Vec3[]), foldedAtoms = new Set<number>()
  function addBondDirection(id: number, direction: Vec3) {
    if (outgoing[id].some(v => dot(v, direction) >= maxCornerCos)) foldedAtoms.add(id)
    outgoing[id].push(direction)
  }
  for (const [a, b] of mesh.edges) {
    const from = atomId(a), to = atomId(b), key = edgeKey(from, to)
    const bond = sub(b, a), distance = length(bond)
    if (!Number.isFinite(distance) || distance <= minEdgeLength) throw new Error(`Invalid length of edge ${key}`)
    if (owners.has(key)) throw new Error(`Duplicate edge ${key}`)
    owners.set(key, [])
    const direction = scale(bond, 1 / distance)
    addBondDirection(from, direction)
    addBondDirection(to, scale(direction, -1))
  }
  const triangles: Triangle[] = [], cageCenter = mean(atoms)
  for (const [index, face] of faces.entries()) {
    const { vertices, center, normal } = face
    const ids = vertices.map(atomId), n = vertices.length
    if (n < 3 || new Set(ids).size !== n) throw new Error(`Face ${index} needs a simple cycle of atoms`)
    const centroid = mean(vertices)
    const centerTolerance = roundoff * Math.max(1, ...vertices.map(p => Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z))))
    if (!finite(center) || length(sub(center, centroid)) > centerTolerance) throw new Error(`Invalid centroid in face ${index}`)
    const rays = vertices.map(p => sub(p, center))
    const wedges = rays.map((r, i) => cross(r, rays[(i + 1) % n]))
    const area = wedges.reduce(add, vec(0, 0, 0)), doubleArea = length(area)
    if (!Number.isFinite(doubleArea) || doubleArea <= 2 * minFaceArea) throw new Error(`Invalid area in face ${index}`)
    const areaNormal = scale(area, 1 / doubleArea)
    if (!finite(normal) || Math.abs(length(normal) - 1) > 1e-6 || dot(normal, areaNormal) < 1 - 1e-6) {
      throw new Error(`Face ${index} has an inconsistent normal`)
    }
    const folded = ids.find(id => foldedAtoms.has(id))
    if (folded !== undefined) throw new Error(`Incident bonds fold back at atom ${folded}`)
    const radial = sub(center, cageCenter)
    if (mesh.meta.surface === 'sphere' && dot(areaNormal, radial) <= roundoff * length(radial)) {
      throw new Error(`Face ${index} does not point outward from the cage`)
    }
    let angle = 0
    const fan: Triangle[] = []
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, a = vertices[i], b = vertices[j]
      const wedge = wedges[i], projectedArea = dot(wedge, areaNormal)
      if (!(projectedArea > 1e-8)) throw new Error(`Inverted or degenerate fan triangle in face ${index}`)
      const projectedDot = dot(rays[i], rays[j]) - dot(rays[i], areaNormal) * dot(rays[j], areaNormal)
      angle += Math.atan2(projectedArea, projectedDot)
      const points: Triple<Vec3> = [center, a, b]
      const box = bounds(points)
      const tolerance = roundoff * Math.max(1, box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z)
      const triangle: Triangle = { ids: [atoms.length + index, ids[i], ids[j]], points,
        normal: scale(wedge, 1 / length(wedge)), face: index, tolerance, ...box }
      const key = edgeKey(ids[i], ids[j]), incidents = owners.get(key)
      if (!incidents || incidents.length >= 2) throw new Error(`Invalid edge incidence for ${key}`)
      incidents.push(triangle)
      fan.push(triangle)
    }
    // Positive turns alone also admit a star polygon winding twice around its center.
    if (Math.abs(angle - 2 * Math.PI) > 1e-6) throw new Error(`Invalid centroid fan winding in face ${index}`)
    if (fan.some((t, i) => dot(t.normal, fan[(i + 1) % n].normal) < minDihedralCos)) {
      throw new Error(`The centroid fan folds back in face ${index}`)
    }
    triangles.push(...fan)
  }
  for (const [key, incidents] of owners) {
    if (!incidents.length) throw new Error(`Edge ${key} is missing its incident face`)
    if (incidents.length === 1) continue
    const [a, b] = incidents, sameDirection = a.ids[1] === b.ids[1]
    if (sameDirection && mesh.meta.surface !== 'mobius') throw new Error(`Inconsistent face winding at edge ${key}`)
    // Transport the second normal through this edge's gluing. Equal edge
    // directions reverse its local normal on the Möbius strip's chart seam.
    const sign = sameDirection ? -1 : 1
    if (sign * dot(a.normal, b.normal) < minDihedralCos || sign * dot(faces[a.face].normal, faces[b.face].normal) < minDihedralCos) {
      throw new Error(`Excessive dihedral fold at edge ${key}`)
    }
  }
  const triangleTests = checkIntersections(triangles, axis)
  return { triangles: triangles.length, triangleTests, intersections: 0 as const }
}

export function checkedEmbedding(mesh: TopologyMesh): TopologyMesh {
  assertPlayableEmbedding(mesh)
  return mesh
}
