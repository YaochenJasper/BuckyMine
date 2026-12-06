import type { UV } from './hexMesh'
import { surfaceMesh, vec } from './ringMesh'

const tau = 2 * Math.PI
const root3 = Math.sqrt(3)
const polar = (r: number, a: number): UV => [r * Math.cos(a), r * Math.sin(a)]

export function nanocone() {
  const shells = 4, sector = Math.PI / 3, retained = 5 * sector
  // Cut a 60° wedge out of a graphene disk centered on a hexagon. Angular
  // expansion glues the two rays and identifies two corners of that hexagon.
  const polygons: UV[][] = [Array.from({ length: 5 }, (_, i) => polar(1, tau * (i + 0.5) / 5))]
  for (let side = 0; side < 5; side++) {
    for (let d = 1; d <= shells; d++) {
      for (let j = 0; j < d; j++) {
        const cx = root3 * (d - j / 2), cy = 1.5 * j
        const centerAngle = Math.atan2(cy, cx)
        polygons.push(Array.from({ length: 6 }, (_, k) => {
          const [dx, dy] = polar(1, (k + 0.5) * sector)
          const x = cx + dx, y = cy + dy
          const relativeAngle = Math.atan2(cx * y - cy * x, cx * x + cy * y)
          const angle = (side * sector + centerAngle + relativeAngle) * tau / retained
          return polar(Math.hypot(x, y), angle)
        }))
      }
    }
  }
  const outer = Math.sqrt(3 * shells * (shells + 1) + 1), mid = (outer + 1) / 2
  const sin = 5 / 6, cos = Math.sqrt(1 - sin * sin), size = 1.05 / (outer * sin)
  return surfaceMesh({ id: 'nanocone', surface: 'cone', doubleSided: true }, polygons,
    ([x, y]) => vec(size * sin * x, size * cos * (mid - Math.hypot(x, y)), -size * sin * y))
}

export function biphenylene() {
  const columns = 5, rows = 5, c = root3 / 2, width = 1 + 2 * c, height = 3
  const square: UV[] = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]
  const hexagon: UV[] = [[0.5, -0.5], [0.5 + c, -1], [width - 0.5, -0.5],
    [width - 0.5, 0.5], [0.5 + c, 1], [0.5, 0.5]]
  const octagon: UV[] = [[-0.5, 0.5], [0.5, 0.5], [0.5 + c, 1], [0.5 + c, 2],
    [0.5, 2.5], [-0.5, 2.5], [-0.5 - c, 2], [-0.5 - c, 1]]
  const polygons: UV[][] = []
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < columns; col++) {
      const x = (col - (columns - 1) / 2) * width, y = (row - (rows - 1) / 2) * height
      const translate = (ring: UV[]) => ring.map(([u, v]): UV => [x + u, y + v])
      polygons.push(translate(square))
      if (col + 1 < columns) polygons.push(translate(hexagon))
      if (row + 1 < rows) polygons.push(translate(octagon))
    }
  }
  return surfaceMesh({ id: 'biphenylene', surface: 'plane', doubleSided: true }, polygons,
    ([x, y]) => vec(x, y, 0))
}

// A geodesic through a,b is the circle orthogonal to the unit disk, or
// its limiting diameter. Inverting in it is an isometry of the Poincaré disk.
function reflectAcrossGeodesic(polygon: UV[], [ax, ay]: UV, [bx, by]: UV): UV[] {
  const det = ax * by - ay * bx
  if (Math.abs(det) < 1e-12) {
    const length = Math.hypot(ax, ay), ux = ax / length, uy = ay / length
    return polygon.map(([x, y]): UV => {
      const proj = 2 * (ux * x + uy * y)
      return [proj * ux - x, proj * uy - y]
    }).reverse()
  }
  const a = (ax * ax + ay * ay + 1) / 2, b = (bx * bx + by * by + 1) / 2
  const cx = (a * by - b * ay) / det, cy = (ax * b - bx * a) / det
  const radius2 = cx * cx + cy * cy - 1
  return polygon.map(([x, y]): UV => {
    const dx = x - cx, dy = y - cy, factor = radius2 / (dx * dx + dy * dy)
    return [cx + factor * dx, cy + factor * dy]
  }).reverse()
}

export function heptagonalSaddle() {
  // In the center–vertex–edge-midpoint triangle, cosh(R) = cot(π/p)cot(π/q).
  const coshR = 1 / (Math.tan(Math.PI / 7) * Math.tan(Math.PI / 3))
  const radius = Math.sqrt((coshR - 1) / (coshR + 1))
  const central = Array.from({ length: 7 }, (_, i) => polar(radius, tau * i / 7))
  const polygons: UV[][] = [central], seen = new Set(['0,0'])
  let layer = [central]
  for (let depth = 0; depth < 2; depth++) {
    const next: UV[][] = []
    for (const ring of layer) {
      ring.forEach((a, j) => {
        const tile = reflectAcrossGeodesic(ring, a, ring[(j + 1) % ring.length])
        const sum = tile.reduce<UV>(([u, v], [x, y]) => [u + x, v + y], [0, 0])
        const key = sum.map(n => Math.round(n * 1e8)).join(',')
        if (!seen.has(key)) { seen.add(key); next.push(tile) }
      })
    }
    polygons.push(...next)
    layer = next
  }
  return surfaceMesh({ id: 'saddle', surface: 'saddle', doubleSided: true }, polygons,
    ([x, y]) => vec(x, y, 0.34 * (x * x + y * y) * Math.cos(3 * Math.atan2(y, x))))
}

const modulo = (v: number, period: number) => ((v % period) + period) % period

export function carbonTorus() {
  const columns = 14, rows = 8, periodU = 3 * columns, periodV = 2 * rows
  // u follows the tips of the point-up honeycomb. All corners and both
  // periodic identifications are integral, independently of the immersion.
  const corners: UV[] = [[2, 0], [1, 1], [-1, 1], [-2, 0], [-1, -1], [1, -1]]
  const polygons: UV[][] = []
  for (let col = 0; col < columns; col++) {
    for (let row = 0; row < rows; row++) {
      const cu = 3 * col, cv = 2 * row + col % 2 - (rows - 1)
      polygons.push(corners.map(([du, dv]): UV => [modulo(cu + du, periodU), modulo(cv + dv, periodV)]))
    }
  }
  return surfaceMesh({ id: 'torus', surface: 'torus', doubleSided: false }, polygons, ([u, v]) => {
    const theta = tau * u / periodU, phi = tau * v / periodV
    const radial = 0.78 + 0.33 * Math.cos(phi)
    return vec(radial * Math.cos(theta), 0.33 * Math.sin(phi), -radial * Math.sin(theta))
  })
}
