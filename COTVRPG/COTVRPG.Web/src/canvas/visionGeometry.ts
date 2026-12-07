import {
  createAngularSegmentQuery,
  visibilityPolygon,
} from '@cotvrpg/cartographic-core'
import type { GeometryPoint, GeometrySegment, VisibilityPoint } from '@cotvrpg/cartographic-core'

export type VisionWall = {
  id: string
  version: number
  x1: number
  y1: number
  x2: number
  y2: number
  thickness: number
  blocksVision: boolean
}

export function buildVisionOcclusionSegments(walls: VisionWall[]): GeometrySegment[] {
  const segments: GeometrySegment[] = []
  for (const wall of walls) {
    if (!wall.blocksVision) continue
    const dx = wall.x2 - wall.x1
    const dy = wall.y2 - wall.y1
    const length = Math.hypot(dx, dy)
    if (!Number.isFinite(length) || length <= 1e-8) continue
    const thickness = Number.isFinite(wall.thickness) && wall.thickness > 0
      ? wall.thickness
      : 1
    const offsetX = -dy / length * thickness / 2
    const offsetY = dx / length * thickness / 2
    const corners: GeometryPoint[] = [
      { x: wall.x1 + offsetX, y: wall.y1 + offsetY },
      { x: wall.x2 + offsetX, y: wall.y2 + offsetY },
      { x: wall.x2 - offsetX, y: wall.y2 - offsetY },
      { x: wall.x1 - offsetX, y: wall.y1 - offsetY }
    ]
    for (let index = 0; index < corners.length; index++) {
      segments.push({ a: corners[index], b: corners[(index + 1) % corners.length] })
    }
  }
  return segments
}

export function calculateTokenVisionPolygon(
  origin: GeometryPoint,
  radius: number,
  segments: GeometrySegment[],
  samplesPerCircle = 64
): VisibilityPoint[] {
  const angularIndex = segments.length
    ? createAngularSegmentQuery(segments, origin)
    : null
  return visibilityPolygon(origin, radius, segments, {
    samplesPerCircle,
    ...(angularIndex ? {
      visitSegmentsForRay: (_direction, visitSegment, angle) => {
        angularIndex.visit(angle, visitSegment)
      }
    } : {})
  })
}
