import { describe, expect, it } from 'vitest'
import { buildVisionOcclusionSegments, calculateTokenVisionPolygon } from './visionGeometry'

describe('CartographicCore vision adapter', () => {
  it('ignores walls that do not block vision and degenerate walls', () => {
    const segments = buildVisionOcclusionSegments([
      { id: 'open', version: 1, x1: 10, y1: -10, x2: 10, y2: 10, thickness: 4, blocksVision: false },
      { id: 'zero', version: 1, x1: 10, y1: 10, x2: 10, y2: 10, thickness: 4, blocksVision: true },
    ])
    expect(segments).toHaveLength(0)
  })

  it('expands blocking walls by thickness before calculating line of sight', () => {
    const segments = buildVisionOcclusionSegments([
      { id: 'wall', version: 1, x1: 40, y1: -30, x2: 40, y2: 30, thickness: 10, blocksVision: true },
    ])
    expect(segments).toHaveLength(4)

    const polygon = calculateTokenVisionPolygon({ x: 0, y: 0 }, 100, segments, 64)
    const forwardRay = polygon.find(point => Math.abs(point.angle) < 1e-8)
    expect(forwardRay).toBeDefined()
    expect(forwardRay!.x).toBeCloseTo(35, 5)
  })

  it('returns an unobstructed radius when there are no blocking walls', () => {
    const polygon = calculateTokenVisionPolygon({ x: 5, y: 7 }, 80, [])
    expect(polygon.length).toBeGreaterThanOrEqual(64)
    expect(polygon.every(point => Math.hypot(point.x - 5, point.y - 7) <= 80 + 1e-7)).toBe(true)
  })
})
