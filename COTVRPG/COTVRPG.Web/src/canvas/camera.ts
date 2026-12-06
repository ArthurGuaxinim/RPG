export type CameraState = { x: number; y: number; zoom: number }

export const MIN_ZOOM = 0.1
export const MAX_ZOOM = 8

export function clampZoom(value: number) {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, value))
}

export function screenToMap(screenX: number, screenY: number, camera: CameraState) {
  return { x: (screenX - camera.x) / camera.zoom, y: (screenY - camera.y) / camera.zoom }
}

export function zoomAt(camera: CameraState, screenX: number, screenY: number, newZoom: number): CameraState {
  const zoom = clampZoom(newZoom)
  const mapPoint = screenToMap(screenX, screenY, camera)
  return { zoom, x: screenX - mapPoint.x * zoom, y: screenY - mapPoint.y * zoom }
}

export function fitCamera(viewportWidth: number, viewportHeight: number, mapWidth: number, mapHeight: number): CameraState {
  const zoom = clampZoom(Math.min(viewportWidth / mapWidth, viewportHeight / mapHeight) * 0.92)
  return {
    zoom,
    x: (viewportWidth - mapWidth * zoom) / 2,
    y: (viewportHeight - mapHeight * zoom) / 2
  }
}
