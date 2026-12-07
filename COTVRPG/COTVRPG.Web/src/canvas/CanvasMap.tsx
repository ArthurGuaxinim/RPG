import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent } from 'react'
import { clampZoom, fitCamera, screenToMap, zoomAt } from './camera'
import type { CameraState } from './camera'
import { supaApi } from '../lib/supaApi'
import { createAngularSegmentQuery, visibilityPolygon } from '@cotvrpg/cartographic-core'

export type MapData = {
  id: string
  campaignId: string
  name: string
  description?: string
  width: number
  height: number
  imageUrl?: string
  unit: string
  scaleSize: number
  gridEnabled: boolean
  gridSize: number
  gridColor: string
  gridOpacity: number
  gridThickness: number
  gridOffsetX: number
  gridOffsetY: number
  backgroundColor: string
  fogEnabled: boolean
}

export type MapTokenData = {
  id: string
  campaignId: string
  mapId: string
  assetId: string
  imageUrl: string
  name: string
  type: string
  x: number
  y: number
  size: number
  rotation: number
  locked: boolean
  visible: boolean
  ownerUserId?: string
  controllerUserId?: string
  visionEnabled: boolean
  visionRange: number
  version: number
  updatedAt: string
}

export type MapLightData = {
  id: string
  campaignId: string
  mapId: string
  x: number
  y: number
  radius: number
  intensity: number
  color: string
  opacity: number
  type: string
  enabled: boolean
  version: number
  updatedAt: string
}

export type MapWallData = {
  id: string
  campaignId: string
  mapId: string
  x1: number
  y1: number
  x2: number
  y2: number
  thickness: number
  blocksVision: boolean
  blocksLight: boolean
  version: number
  updatedAt: string
}

export type MapFogAreaData = {
  id: string
  campaignId: string
  mapId: string
  mode: 'revealed'|'hidden'
  x: number
  y: number
  radius: number
  version: number
  updatedAt: string
}

function buildVisionOcclusionSegments(walls: MapWallData[]) {
  const segments: { a: { x: number; y: number }; b: { x: number; y: number } }[] = []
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
    const corners = [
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

type Props = {
  map: MapData
  readOnlyControls: boolean
  currentUserId: string
  tokens: MapTokenData[]
  selectedTokenId: string | null
  onSelectToken: (id: string | null) => void
  onTokenMove: (id: string, x: number, y: number, patch?: Partial<MapTokenData>) => void
  onTokenCommit: (token: MapTokenData) => void
  onCameraSave: (camera: CameraState) => Promise<void>
  onGridChange: (patch: Partial<MapData>) => void
  onOpenManager: () => void
  panToolActive?: boolean
  lights?: MapLightData[]
  walls?: MapWallData[]
  fogAreas?: MapFogAreaData[]
  fogEnabled?: boolean
  canvasTool?: 'select'|'pan'|'light'|'wall'|'fog-reveal'|'fog-hide'
  onCreateLight?: (x: number, y: number) => void
  onCreateWall?: (x1: number, y1: number, x2: number, y2: number) => void
  onCreateFog?: (mode: 'revealed'|'hidden', x: number, y: number) => void
}

export function CanvasMap({
  map, readOnlyControls, currentUserId, tokens, selectedTokenId, onSelectToken,
  onTokenMove, onTokenCommit, onCameraSave, onGridChange, onOpenManager, panToolActive=false,
  lights=[], walls=[], fogAreas=[], fogEnabled=false, canvasTool='select',
  onCreateLight, onCreateWall, onCreateFog
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const frameRef = useRef<number>(0)
  const drawRef = useRef<() => void>(() => {})
  const imageRef = useRef<HTMLImageElement | null>(null)
  const tokenImagesRef = useRef(new Map<string, HTMLImageElement>())
  const visionCacheRef = useRef(new Map<string, { signature: string; polygon: { x: number; y: number; angle: number }[] }>())
  const cameraRef = useRef<CameraState>({ x: 0, y: 0, zoom: 1 })
  const dragRef = useRef<
    | { kind: 'camera'; pointerId: number; x: number; y: number; camera: CameraState }
    | { kind: 'token'; pointerId: number; token: MapTokenData; offsetX: number; offsetY: number; moved: boolean }
    | { kind: 'resize'; pointerId: number; token: MapTokenData; aspect: number }
    | { kind: 'rotate'; pointerId: number; token: MapTokenData; centerX: number; centerY: number }
    | { kind: 'wall-create'; pointerId: number; x1: number; y1: number }
    | null
  >(null)
  const sizeRef = useRef({ width: 0, height: 0 })
  const cameraLoadedRef = useRef(false)
  const [camera, setCamera] = useState<CameraState>({ x: 0, y: 0, zoom: 1 })
  const [cursor, setCursor] = useState({ x: 0, y: 0 })
  const [size, setSize] = useState({ width: 0, height: 0 })

  useEffect(() => {
    let cancelled = false
    cameraLoadedRef.current = false
    supaApi(`/campaigns/${map.campaignId}/maps/${map.id}/camera`)
      .catch(() => null)
      .then(data => {
        if (cancelled || !data) return
        if (!data.hasSaved) {
          const viewport = sizeRef.current.width > 0 && sizeRef.current.height > 0
            ? sizeRef.current
            : canvasRef.current?.getBoundingClientRect()
          const next = fitCamera(viewport?.width || 1, viewport?.height || 1, map.width, map.height)
          cameraRef.current = next
          cameraLoadedRef.current = true
          setCamera(next)
          return
        }
        const next = { x: Number(data.cameraX), y: Number(data.cameraY), zoom: clampZoom(Number(data.zoom)) }
        cameraRef.current = next
        cameraLoadedRef.current = true
        setCamera(next)
      })
    return () => { cancelled = true }
  }, [map.id, map.campaignId])

  useEffect(() => {
    imageRef.current = null
    if (!map.imageUrl) return
    const image = new Image()
    image.decoding = 'async'
    image.onload = () => {
      imageRef.current = image
      drawRef.current()
    }
    image.onerror = () => {
      imageRef.current = null
    }
    image.src = map.imageUrl
  }, [map.imageUrl])

  useEffect(() => {
    const urls = new Set(tokens.map(token => token.imageUrl))
    for (const url of urls) {
      if (tokenImagesRef.current.has(url)) continue
      const image = new Image()
      image.decoding = 'async'
      image.onload = () => drawRef.current()
      image.src = url
      tokenImagesRef.current.set(url, image)
    }
    draw()
  }, [tokens])

  useEffect(() => {
    const canvas = canvasRef.current
    const container = canvas?.parentElement
    if (!canvas || !container) return
    const resize = () => {
      const rect = container.getBoundingClientRect()
      const width = rect.width
      const height = rect.height
      if (width <= 0 || height <= 0) return
      const previous = sizeRef.current
      if (previous.width > 0 && previous.height > 0 &&
          (previous.width !== width || previous.height !== height)) {
        const current = cameraRef.current
        const center = screenToMap(previous.width / 2, previous.height / 2, current)
        const next = {
          ...current,
          x: width / 2 - center.x * current.zoom,
          y: height / 2 - center.y * current.zoom
        }
        cameraRef.current = next
        setCamera(next)
      }
      sizeRef.current = { width, height }
      const ratio = window.devicePixelRatio || 1
      canvas.width = Math.round(width * ratio)
      canvas.height = Math.round(height * ratio)
      setSize({ width, height })
    }
    const observer = new ResizeObserver(resize)
    observer.observe(container)
    window.addEventListener('resize', resize)
    resize()
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', resize)
    }
  }, [])

  useEffect(() => {
    cameraRef.current = camera
    draw()
  }, [camera, map, selectedTokenId, size, tokens])

  function draw() {
    cancelAnimationFrame(frameRef.current)
    frameRef.current = requestAnimationFrame(() => {
      const canvas = canvasRef.current
      if (!canvas) return
      const context = canvas.getContext('2d')
      if (!context) return
      const ratio = window.devicePixelRatio || 1
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      context.clearRect(0, 0, size.width, size.height)
      context.fillStyle = map.backgroundColor
      context.fillRect(0, 0, size.width, size.height)
      context.save()
      context.translate(camera.x, camera.y)
      context.scale(camera.zoom, camera.zoom)

      const viewportMap = screenToMap(0, 0, camera)
      const viewportBottom = screenToMap(size.width, size.height, camera)
      context.fillStyle = '#252a3a'
      context.fillRect(0, 0, map.width, map.height)
      if (imageRef.current) {
        context.drawImage(imageRef.current, 0, 0, map.width, map.height)
      } else {
        context.strokeStyle = 'rgba(143,152,170,.18)'
        context.lineWidth = 1
        context.strokeRect(0, 0, map.width, map.height)
      }
      drawRef.current = draw

      if (map.gridEnabled) {
        context.beginPath()
        context.strokeStyle = map.gridColor
        context.globalAlpha = map.gridOpacity
        context.lineWidth = map.gridThickness / camera.zoom
        const left = Math.max(0, Math.floor((viewportMap.x - map.gridOffsetX) / map.gridSize) * map.gridSize + map.gridOffsetX)
        const top = Math.max(0, Math.floor((viewportMap.y - map.gridOffsetY) / map.gridSize) * map.gridSize + map.gridOffsetY)
        const right = Math.min(map.width, viewportBottom.x)
        const bottom = Math.min(map.height, viewportBottom.y)
        for (let x = left; x <= right; x += map.gridSize) {
          context.moveTo(x, Math.max(0, viewportMap.y))
          context.lineTo(x, bottom)
        }
        for (let y = top; y <= bottom; y += map.gridSize) {
          context.moveTo(Math.max(0, viewportMap.x), y)
          context.lineTo(right, y)
        }
        context.stroke()
        context.globalAlpha = 1
      }

      for (const light of lights) {
        if (!light.enabled) continue
        context.save()
        context.globalCompositeOperation = 'lighter'
        context.globalAlpha = light.opacity
        const gradient = context.createRadialGradient(light.x, light.y, 0,
          light.x, light.y, light.radius)
        gradient.addColorStop(0, light.color)
        gradient.addColorStop(0.55, `${light.color}99`)
        gradient.addColorStop(1, `${light.color}00`)
        context.fillStyle = gradient
        context.beginPath()
        context.arc(light.x, light.y, light.radius, 0, Math.PI * 2)
        context.fill()
        context.restore()
      }

      for (const wall of walls) {
        context.save()
        context.strokeStyle = wall.blocksVision && wall.blocksLight
          ? '#ff9f70'
          : wall.blocksVision ? '#d5b56b' : '#77b8d4'
        context.lineWidth = wall.thickness
        context.beginPath()
        context.moveTo(wall.x1, wall.y1)
        context.lineTo(wall.x2, wall.y2)
        context.stroke()
        context.restore()
      }

      if (fogEnabled) {
        context.save()
        context.fillStyle = 'rgba(2,6,18,.72)'
        context.fillRect(0, 0, map.width, map.height)
        context.globalCompositeOperation = 'destination-out'
        for (const area of fogAreas) {
          if (area.mode !== 'revealed') continue
          context.beginPath()
          context.arc(area.x, area.y, area.radius, 0, Math.PI * 2)
          context.fill()
        }

        // Visão dinâmica: o núcleo calcula o contorno geométrico, enquanto o
        // Canvas continua responsável por compor a névoa e desenhar os tokens.
        const visionSegments = buildVisionOcclusionSegments(walls)
        const wallSignature = walls
          .filter(wall => wall.blocksVision)
          .map(wall => `${wall.id}:${wall.version}:${wall.x1},${wall.y1},${wall.x2},${wall.y2},${wall.thickness}`)
          .join('|')
        for (const token of tokens) {
          const controlledByCurrentUser = token.controllerUserId === currentUserId
          if (!token.visionEnabled || (!readOnlyControls && !controlledByCurrentUser) ||
              !Number.isFinite(token.visionRange) || token.visionRange <= 0) continue
          const signature = `${wallSignature}|${token.x},${token.y},${token.visionRange}`
          const cached = visionCacheRef.current.get(token.id)
          let polygon = cached?.signature === signature ? cached.polygon : null
          if (!polygon) {
            const origin = { x: token.x, y: token.y }
            const angularIndex = visionSegments.length
              ? createAngularSegmentQuery(visionSegments, origin)
              : null
            polygon = visibilityPolygon(origin, token.visionRange, visionSegments, {
              samplesPerCircle: 64,
              ...(angularIndex ? {
                visitSegmentsForRay: (_direction, visitSegment, angle) => {
                  angularIndex.visit(angle, visitSegment)
                }
              } : {})
            })
            visionCacheRef.current.set(token.id, { signature, polygon })
            if (visionCacheRef.current.size > 128) {
              visionCacheRef.current.delete(visionCacheRef.current.keys().next().value!)
            }
          }
          if (polygon.length < 3) continue
          context.beginPath()
          context.moveTo(polygon[0].x, polygon[0].y)
          for (let index = 1; index < polygon.length; index++) {
            context.lineTo(polygon[index].x, polygon[index].y)
          }
          context.closePath()
          context.fill()
        }
        context.restore()
      }

      for (const token of tokens) {
        const margin = token.size
        if (token.x + margin < viewportMap.x || token.x - margin > viewportBottom.x ||
            token.y + margin < viewportMap.y || token.y - margin > viewportBottom.y)
          continue
        const image = tokenImagesRef.current.get(token.imageUrl)
        const aspect = image?.naturalWidth && image.naturalHeight
          ? image.naturalWidth / image.naturalHeight
          : 1
        const width = aspect >= 1 ? token.size : token.size * aspect
        const height = aspect >= 1 ? token.size / aspect : token.size
        context.save()
        context.translate(token.x, token.y)
        context.rotate(token.rotation * Math.PI / 180)
        if (image?.complete && image.naturalWidth > 0) {
          context.drawImage(image, -width / 2, -height / 2, width, height)
        } else {
          context.fillStyle = '#7770db'
          context.beginPath()
          context.arc(0, 0, token.size / 2, 0, Math.PI * 2)
          context.fill()
        }
        if (token.id === selectedTokenId) {
          context.strokeStyle = token.locked ? '#d5b56b' : '#aaa5ff'
          context.lineWidth = 2 / camera.zoom
          context.setLineDash(token.locked ? [5 / camera.zoom, 4 / camera.zoom] : [])
          context.strokeRect(-width / 2 - 3 / camera.zoom, -height / 2 - 3 / camera.zoom,
            width + 6 / camera.zoom, height + 6 / camera.zoom)
          context.setLineDash([])
          const handleSize = 8 / camera.zoom
          context.fillStyle = '#aaa5ff'
          context.fillRect(width / 2 + 3 / camera.zoom - handleSize / 2,
            height / 2 + 3 / camera.zoom - handleSize / 2, handleSize, handleSize)
          context.beginPath()
          context.moveTo(0, -height / 2 - 3 / camera.zoom)
          context.lineTo(0, -height / 2 - 20 / camera.zoom)
          context.strokeStyle = '#aaa5ff'
          context.stroke()
          context.beginPath()
          context.arc(0, -height / 2 - 24 / camera.zoom, handleSize / 2, 0, Math.PI * 2)
          context.fill()
        }
        context.restore()
      }
      context.restore()
    })
  }

  function updateCamera(next: CameraState) {
    cameraRef.current = next
    setCamera(next)
  }

  function handleWheel(event: ReactWheelEvent<HTMLCanvasElement>) {
    event.preventDefault()
    const rect = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12
    updateCamera(zoomAt(cameraRef.current, x, y, cameraRef.current.zoom * factor))
  }

  function canMoveToken(token: MapTokenData) {
    return readOnlyControls || (!token.locked && token.controllerUserId === currentUserId)
  }

  function findTokenAt(x: number, y: number) {
    return [...tokens].reverse().find(token => {
      const radians = -token.rotation * Math.PI / 180
      const dx = x - token.x
      const dy = y - token.y
      const localX = dx * Math.cos(radians) - dy * Math.sin(radians)
      const localY = dx * Math.sin(radians) + dy * Math.cos(radians)
      return Math.abs(localX) <= token.size / 2 && Math.abs(localY) <= token.size / 2
    })
  }

  function findSelectedHandle(x: number, y: number, token: MapTokenData) {
    const radians = token.rotation * Math.PI / 180
    const dx = x - token.x
    const dy = y - token.y
    const localX = dx * Math.cos(radians) + dy * Math.sin(radians)
    const localY = -dx * Math.sin(radians) + dy * Math.cos(radians)
    const image = tokenImagesRef.current.get(token.imageUrl)
    const aspect = image?.naturalWidth && image.naturalHeight
      ? image.naturalWidth / image.naturalHeight
      : 1
    const width = aspect >= 1 ? token.size : token.size * aspect
    const height = aspect >= 1 ? token.size / aspect : token.size
    const tolerance = 12 / cameraRef.current.zoom
    if (Math.abs(localX - (width / 2 + 3 / cameraRef.current.zoom)) <= tolerance &&
        Math.abs(localY - (height / 2 + 3 / cameraRef.current.zoom)) <= tolerance)
      return 'resize' as const
    const handleDistance = Math.hypot(localX, localY + height / 2 + 24 / cameraRef.current.zoom)
    if (handleDistance <= tolerance)
      return 'rotate' as const
    return null
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const rect = event.currentTarget.getBoundingClientRect()
    const point = screenToMap(event.clientX - rect.left, event.clientY - rect.top, cameraRef.current)
    if (panToolActive) {
      onSelectToken(null)
      dragRef.current = {
        kind: 'camera',
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        camera: cameraRef.current
      }
      return
    }
    if (canvasTool === 'light') {
      onCreateLight?.(point.x, point.y)
      return
    }
    if (canvasTool === 'fog-reveal') {
      onCreateFog?.('revealed', point.x, point.y)
      return
    }
    if (canvasTool === 'fog-hide') {
      onCreateFog?.('hidden', point.x, point.y)
      return
    }
    if (canvasTool === 'wall') {
      dragRef.current = {
        kind: 'wall-create',
        pointerId: event.pointerId,
        x1: point.x,
        y1: point.y
      }
      return
    }
    const token = findTokenAt(point.x, point.y)
    if (token) {
      onSelectToken(token.id)
      if (token.id === selectedTokenId && canMoveToken(token)) {
        const handle = findSelectedHandle(point.x, point.y, token)
        if (handle === 'resize') {
          const image = tokenImagesRef.current.get(token.imageUrl)
          const aspect = image?.naturalWidth && image.naturalHeight
            ? image.naturalWidth / image.naturalHeight
            : 1
          dragRef.current = { kind: 'resize', pointerId: event.pointerId, token, aspect }
          return
        }
        if (handle === 'rotate') {
          dragRef.current = {
            kind: 'rotate',
            pointerId: event.pointerId,
            token,
            centerX: token.x,
            centerY: token.y
          }
          return
        }
      }
      if (canMoveToken(token)) {
        dragRef.current = {
          kind: 'token',
          pointerId: event.pointerId,
          token,
          offsetX: point.x - token.x,
          offsetY: point.y - token.y,
          moved: false
        }
      }
      return
    }
    onSelectToken(null)
    dragRef.current = {
      kind: 'camera',
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      camera: cameraRef.current
    }
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    const point = screenToMap(event.clientX - rect.left, event.clientY - rect.top, cameraRef.current)
    setCursor(point)
    const drag = dragRef.current
    if (!drag) {
      const hovered = findTokenAt(point.x, point.y)
      event.currentTarget.style.cursor = hovered
        ? canMoveToken(hovered) ? 'move' : 'not-allowed'
        : 'grab'
    }
    if (!drag || drag.pointerId !== event.pointerId) return
    if (drag.kind === 'resize') {
      const dx = point.x - drag.token.x
      const dy = point.y - drag.token.y
      const rotated = -drag.token.rotation * Math.PI / 180
      const localX = dx * Math.cos(rotated) - dy * Math.sin(rotated)
      const localY = dx * Math.sin(rotated) + dy * Math.cos(rotated)
      const size = Math.max(8, Math.abs(localX), Math.abs(localY))
      drag.token = { ...drag.token, size }
      onTokenMove(drag.token.id, drag.token.x, drag.token.y, { size })
      return
    }
    if (drag.kind === 'rotate') {
      const angle = Math.atan2(point.y - drag.centerY, point.x - drag.centerX) * 180 / Math.PI + 90
      const normalized = (Math.round(angle / 1) + 360) % 360
      drag.token = { ...drag.token, rotation: normalized }
      onTokenMove(drag.token.id, drag.token.x, drag.token.y, { rotation: normalized })
      return
    }
    if (drag.kind === 'token') {
      let x = point.x - drag.offsetX
      let y = point.y - drag.offsetY
      if (map.gridEnabled) {
        x = Math.round((x - map.gridOffsetX) / map.gridSize) * map.gridSize + map.gridOffsetX
        y = Math.round((y - map.gridOffsetY) / map.gridSize) * map.gridSize + map.gridOffsetY
      }
      drag.moved = true
      drag.token = { ...drag.token, x, y }
      onTokenMove(drag.token.id, x, y)
      return
    }
    if (drag.kind === 'wall-create') return
    if (drag.kind !== 'camera') return
    const dx = event.clientX - drag.x
    const dy = event.clientY - drag.y
    updateCamera({
      zoom: drag.camera.zoom,
      x: drag.camera.x + dx,
      y: drag.camera.y + dy
    })
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    if (drag.kind === 'wall-create') {
      const rect = event.currentTarget.getBoundingClientRect()
      const point = screenToMap(event.clientX - rect.left, event.clientY - rect.top, cameraRef.current)
      onCreateWall?.(drag.x1, drag.y1, point.x, point.y)
    }
    if (drag.kind === 'camera') onCameraSave(cameraRef.current)
    else if (drag.kind === 'resize' || drag.kind === 'rotate') onTokenCommit(drag.token)
    else if (drag.kind === 'token' && drag.moved) onTokenCommit(drag.token)
    dragRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId)
  }

  function handleFit() {
    updateCamera(fitCamera(size.width, size.height, map.width, map.height))
  }

  function handleCenter() {
    updateCamera({
      zoom: cameraRef.current.zoom,
      x: (size.width - map.width * cameraRef.current.zoom) / 2,
      y: (size.height - map.height * cameraRef.current.zoom) / 2
    })
  }

  function zoomBy(factor: number) {
    updateCamera(zoomAt(cameraRef.current, size.width / 2, size.height / 2,
      cameraRef.current.zoom * factor))
  }

  useEffect(() => {
    if (!cameraLoadedRef.current) return
    const timer = window.setTimeout(() => onCameraSave(camera), 700)
    return () => window.clearTimeout(timer)
  }, [camera])

  return (
    <div className="canvas-shell">
      <canvas
        ref={canvasRef}
        className="map-canvas"
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      />
      <div className="canvas-toolbar">
        <button type="button" onClick={() => zoomBy(1 / 1.2)} title="Diminuir zoom">−</button>
        <span>{Math.round(camera.zoom * 100)}%</span>
        <button type="button" onClick={() => zoomBy(1.2)} title="Aumentar zoom">+</button>
        <button type="button" onClick={handleFit} title="Ajustar à tela">Fit</button>
        <button type="button" onClick={handleCenter} title="Centralizar">Centro</button>
        <button type="button" onClick={onOpenManager}>Mapas</button>
      </div>
      {readOnlyControls && (
        <label className="grid-toggle">
          <input type="checkbox" checked={map.gridEnabled}
            onChange={event => onGridChange({ gridEnabled: event.target.checked })} />
          Grid
        </label>
      )}
      <div className="coordinate-readout">
        X {Math.round(cursor.x)} · Y {Math.round(cursor.y)} · {map.unit}
      </div>
    </div>
  )
}
