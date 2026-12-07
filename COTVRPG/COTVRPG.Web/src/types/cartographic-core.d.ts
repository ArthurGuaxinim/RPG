declare module '@cotvrpg/cartographic-core' {
  export type GeometryPoint = { x: number; y: number }
  export type GeometrySegment = { a: GeometryPoint; b: GeometryPoint }
  export type VisibilityPoint = GeometryPoint & { angle: number }
  export type AngularSegmentQuery = {
    entryCount: number
    globalCount: number
    visit(angle: number, visitSegment: (segment: GeometrySegment) => void): number
  }

  export function createAngularSegmentQuery(
    segments: GeometrySegment[],
    origin: GeometryPoint,
    binCount?: number
  ): AngularSegmentQuery | null

  export function visibilityPolygon(
    origin: GeometryPoint,
    radius: number,
    segments: GeometrySegment[],
    options?: {
      samplesPerCircle?: number
      visitSegmentsForRay?: (
        direction: GeometryPoint,
        visitSegment: (segment: GeometrySegment) => void,
        angle: number
      ) => void
    }
  ): VisibilityPoint[]
}
