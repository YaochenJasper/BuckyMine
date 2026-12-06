import { generateFullerene, subdivideIcosahedron, type ModelId, type SubdivisionFrequency, type Vec3 } from './fullerene'
import { add, aroundNormal, cross, dot, ringMesh, scale, sub, unit, vec } from './ringMesh'
import { checkedEmbedding } from './geometryCheck'

function closedCage(id: ModelId, atoms: Vec3[], rings: number[][]) {
  const mesh = ringMesh({ id, surface: 'sphere', doubleSided: false }, atoms, rings, p => p)
  // Leave headroom for a recessed panel even on the largest dodecahedral faces.
  mesh.meta.innerCoreRadius = Math.min(...mesh.faces.map(f => dot(f.normal, f.center))) - 0.053
  return checkedEmbedding(mesh)
}

const dualIds = { 1: 'c20', 2: 'c80', 3: 'c180', 4: 'c320' } as const

export function dualFullerene(k: SubdivisionFrequency) {
  const { vertices, triangles } = subdivideIcosahedron(k)
  const rings = vertices.map(() => [] as number[])
  const poles = triangles.map(([a, b, c], id) => {
    rings[a].push(id)
    rings[b].push(id)
    rings[c].push(id)
    // The polar of the facet plane n·x=d is n/d. Every dual face is
    // therefore planar, even when the subdivided triangles differ in area.
    const normal = cross(sub(vertices[b], vertices[a]), sub(vertices[c], vertices[a]))
    return scale(normal, 1 / dot(normal, vertices[a]))
  })
  const radius = Math.max(...poles.map(p => Math.hypot(p.x, p.y, p.z)))
  const atoms = poles.map(p => scale(p, 1 / radius))
  rings.forEach((ring, i) => aroundNormal(atoms, ring, vertices[i]))
  return closedCage(dualIds[k], atoms, rings)
}

export function truncatedCuboctahedron() {
  const lengths = [1, 1 + Math.SQRT2, 1 + 2 * Math.SQRT2]
  const radius = Math.hypot(...lengths), atoms: Vec3[] = []
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      if (i === j) continue
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
        atoms.push(scale(vec(sx * lengths[i], sy * lengths[j], sz * lengths[3 - i - j]), 1 / radius))
      }
    }
  }
  // The 26 supporting directions are the coordinate axes, diagonals of
  // coordinate planes, and body diagonals. Consecutive extremes are 2 apart
  // before normalization and are exactly the shortest pairs of vertices.
  const rings: number[][] = []
  for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) {
    if (x === 0 && y === 0 && z === 0) continue
    const normal = unit(vec(x, y, z)), projections = atoms.map(p => dot(p, normal))
    const support = Math.max(...projections)
    const ids = projections.flatMap((v, i) => Math.abs(v - support) < 1e-10 ? [i] : [])
    rings.push(aroundNormal(atoms, ids, normal))
  }
  return closedCage('c48', atoms, rings)
}

export function rugbyFullerene() {
  const c60 = generateFullerene(1), yAxis = c60.faces[0].normal
  const xAxis = unit(cross(vec(0, 0, 1), yAxis)), zAxis = cross(xAxis, yAxis)
  const aligned = c60.atoms.map(p => vec(dot(p, xAxis), dot(p, yAxis), dot(p, zAxis)))
  const capHeight = Math.min(...aligned.map(p => Math.abs(p.y)))
  const c = Math.cos(Math.PI / 5), s = Math.sin(Math.PI / 5)
  const atoms = aligned.map(({ x, y, z }) => y > 0 ? vec(x, y + capHeight, z)
    : vec(c * x + s * z, y - capHeight, -s * x + c * z))
  const ids = new Map(c60.atoms.map((p, i) => [p, i]))
  const fromNorth = new Map<number, number>(), fromSouth = new Map<number, number>()
  for (const [a, b] of c60.edges) {
    const i = ids.get(a)!, j = ids.get(b)!
    if (aligned[i].y * aligned[j].y > 0) continue
    const [north, south] = aligned[i].y > 0 ? [i, j] : [j, i]
    const { x, z } = aligned[south], middle = atoms.length
    atoms.push(vec(x, 0, z))
    fromNorth.set(north, middle)
    fromSouth.set(south, middle)
  }
  const key = (p: Vec3) => [p.x, p.y, p.z].map(value => Math.round(1e9 * value)).join(',')
  const byPosition = new Map(atoms.map((p, i) => [key(p), i]))
  const mirror = (i: number) => byPosition.get(key(vec(atoms[i].x, -atoms[i].y, atoms[i].z)))!
  const rings: number[][] = []
  for (const face of c60.faces) {
    const rim = face.vertices.map(p => ids.get(p)!)
    const north = rim.filter(i => aligned[i].y > 0)
    if (north.length === 0 || north.length === rim.length) {
      rings.push(rim)
    } else if (north.length === 4) {
      // Complete the upper cap's four-atom arc with an equatorial dimer.
      const upper = rim.map(i => aligned[i].y > 0 ? i : fromSouth.get(i)!)
      rings.push(upper, upper.map(mirror).reverse())
    } else {
      // The two-atom arcs face one another across the five new equatorial hexagons.
      const [a, b] = north
      const belt = [a, b, fromNorth.get(b)!, mirror(b), mirror(a), fromNorth.get(a)!]
      const area = belt.reduce((n, i, j) => add(n, cross(atoms[i], atoms[belt[(j + 1) % belt.length]])), vec(0, 0, 0))
      rings.push(dot(area, atoms[a]) > 0 ? belt : belt.reverse())
    }
  }
  return closedCage('c70', atoms, rings)
}
