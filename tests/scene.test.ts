import { expect, it, vi } from 'vitest'
import { Raycaster, Vector3 } from 'three'
import { createNanotube } from '../src/core/nanotube'
import { topologyPresets } from '../src/core/topologies'
import { CarbonCage } from '../src/ui/cage'
import { glyphFor, LabelAtlas } from '../src/ui/labels'

it('etches single- and double-digit clues as text on large rings', () => {
  const fillText = vi.fn(), measureText = () => ({ actualBoundingBoxAscent: 80, actualBoundingBoxDescent: 2 })
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ fillText, measureText }) }) })
  const atlas = new LabelAtlas()
  try {
    for (let clue = 1; clue <= 12; clue++) atlas.material(glyphFor({ state: 'revealed', clue }))
    expect(fillText.mock.calls.map(([text]) => text)).toEqual(Array.from({ length: 12 }, (_, i) => String(i + 1)))
  } finally {
    atlas.dispose()
    vi.unstubAllGlobals()
  }
})

it('picks every developed CNT and Möbius panel at its actual flat center, and closes the same cut on return', () => {
  for (const mesh of [createNanotube(9, 4), topologyPresets.mobius.create()]) {
    const cage = new CarbonCage(mesh)
    expect(typeof cage.setUnroll).toBe('function')
    const ray = new Raycaster()
    for (const t of [.16, .50, .93, 1, 0]) {
      cage.setUnroll(t)
      cage.alignView(new Vector3(0, 0, 1), 350)
      cage.group.updateMatrixWorld(true)
      for (const face of cage.faces) {
        const { x, y, z } = face.normal
        expect(Math.hypot(x, y, z)).toBeCloseTo(1, 8)
        if (t !== 1) continue
        expect(z).toBeCloseTo(1, 9)
        const center = mesh.flatFaces![face.id].center
        ray.set(new Vector3(center.x, center.y, 5), new Vector3(0, 0, -1))
        expect(ray.intersectObjects(cage.pickables, false)[0]?.object.userData.ringId).toBe(face.id)
      }
    }
    expect(cage.faces.map(f => f.vertices)).toEqual(mesh.faces.map(f => f.vertices))
    cage.dispose()
  }
})
