export type RestKind = 'short' | 'long'

export type HitDiceState = {
  total: number
  available: number
  conModifier: number
  dieSides: number
}

export type RestResource = {
  id?: string
  name?: string
  current?: string | number
  total?: string | number
  recoveryShort?: boolean
  recoveryLong?: boolean
  recovery?: 'none' | 'short' | 'long'
}

export type ResourceCountField = 'total' | 'current'

export function updateResourceCount(
  resource: RestResource,
  field: ResourceCountField,
  rawValue: string,
): RestResource {
  if (rawValue !== '' && (!/^\d+$/.test(rawValue) || !Number.isSafeInteger(Number(rawValue))))
    return resource

  const next = { ...resource, [field]: rawValue }
  if (field === 'total' && rawValue !== '' && next.current !== '' && next.current != null) {
    const current = Number(next.current)
    if (Number.isSafeInteger(current) && current > Number(rawValue))
      next.current = rawValue
  }
  if (field === 'current' && rawValue !== '' && next.total !== '' && next.total != null) {
    const total = Number(next.total)
    if (Number.isSafeInteger(total) && total >= 0)
      next.current = String(Math.min(Number(rawValue), total))
  }
  return next
}

export function adjustResourceCount(
  resource: RestResource,
  field: ResourceCountField,
  delta: number,
): RestResource {
  const current = Number(resource[field])
  const value = Number.isSafeInteger(current) && current >= 0 ? current : 0
  const adjusted = Math.max(0, value + Math.trunc(delta))
  return updateResourceCount(resource, field, String(adjusted))
}

export function normalizeLongRestDice(total: number, available: number): number {
  const safeTotal = Math.max(0, Math.floor(total))
  const safeAvailable = Math.max(0, Math.min(safeTotal, Math.floor(available)))
  return Math.max(0, Math.min(safeTotal - safeAvailable, Math.max(1, Math.floor(safeTotal / 2))))
}

export function rollHitDice(state: HitDiceState, count: number, random: () => number = Math.random): {
  count: number
  rolls: number[]
  recovered: number
  remaining: number
} {
  const usableCount = Math.max(0, Math.min(Math.floor(count), state.available))
  const rolls = Array.from({ length: usableCount }, () =>
    Math.max(1, Math.min(state.dieSides, 1 + Math.floor(random() * state.dieSides))),
  )
  return {
    count: usableCount,
    rolls,
    recovered: rolls.reduce((sum, roll) => sum + Math.max(0, roll + state.conModifier), 0),
    remaining: state.available - usableCount,
  }
}

export function recoverResources(resources: RestResource[], kind: RestKind): RestResource[] {
  return resources.map(resource => {
    const explicit = resource.recovery
    const recover = explicit
      ? explicit === 'long'
        ? kind === 'long'
        : explicit === 'short'
          ? kind === 'short'
          : false
      : kind === 'short' ? Boolean(resource.recoveryShort) : Boolean(resource.recoveryLong)
    const maximum = Number(resource.total)
    if (!Number.isSafeInteger(maximum) || maximum < 0) return resource
    if (recover) return { ...resource, current: String(maximum) }

    if (resource.current == null || resource.current === '') return resource
    const current = Number(resource.current)
    if (!Number.isSafeInteger(current)) return resource
    const boundedCurrent = Math.max(0, Math.min(maximum, current))
    return current === boundedCurrent
      ? resource
      : { ...resource, current: String(boundedCurrent) }
  })
}
