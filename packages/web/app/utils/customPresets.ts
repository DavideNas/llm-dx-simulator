import type {
  DualGpuConfig,
  HardwareCategory,
  HardwareComponentsMeta,
  HardwareProfile
} from '~/types/simulator'
import { MIN_RAM_CAPACITY_GB } from '~/utils/hardwareDb'

export const CUSTOM_PRESETS_KEY = 'llm-dx-custom-presets-v1'
export const CUSTOM_PRESET_DRAFT_KEY = 'llm-dx-custom-preset-draft-v1'
export const MAX_CUSTOM_PRESETS = 30
export const MAX_PRESET_WATTS = 1600

export interface RigDraftSnapshot {
  rawInput?: string
  category?: HardwareCategory
  cpuId?: string
  gpuId?: string
  dualGpuEnabled?: boolean
  secondaryGpuId?: string
  ramProfileId?: string
  ramKitLabel?: string
  ramCapacityGb?: number
  ddr5MtPerSec?: number
  ramChannels?: number
  /** @deprecated Mantenuto solo per retrocompatibilità con draft precedenti */
  storageId?: string
  /** @deprecated Mantenuto solo per retrocompatibilità con draft precedenti */
  moboLabel?: string
}

export interface CustomPresetRecord extends HardwareProfile {
  isCustom?: true
  updatedAt?: string
  draft?: RigDraftSnapshot
}

export interface UpsertPresetResult {
  list: CustomPresetRecord[]
  saved: CustomPresetRecord
  conflictWith?: CustomPresetRecord
}

export function normalizePresetName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ')
}

export function createPresetId(name: string): string {
  const slug =
    normalizePresetName(name)
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32) || 'custom-rig'

  const suffix =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10)

  return `custom-${slug}-${suffix}`
}

function normalizeDualGpu(item: CustomPresetRecord): DualGpuConfig | undefined {
  const draft = item.draft
  if (draft?.dualGpuEnabled === false) return undefined

  if (item.dualGpu?.enabled) {
    const secondaryId = item.dualGpu.secondaryGpuId || draft?.secondaryGpuId
    return secondaryId
      ? { ...item.dualGpu, enabled: true, secondaryGpuId: secondaryId }
      : undefined
  }

  if (draft?.dualGpuEnabled && draft.secondaryGpuId) {
    return {
      enabled: true,
      secondaryGpuId: draft.secondaryGpuId
    }
  }

  return undefined
}

function sanitizeWattsValue(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.min(MAX_PRESET_WATTS, Math.round(value))
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.min(MAX_PRESET_WATTS, Math.round(parsed))
    }
  }
  return fallback
}

function cleanOptionalText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed ? trimmed : undefined
}

function hasExplicitUnifiedSoC(item: CustomPresetRecord): boolean {
  const hay = `${item.id ?? ''} ${item.name ?? ''} ${item.components?.cpu ?? ''} ${item.components?.gpu ?? ''}`.toLowerCase()
  return (
    hay.includes('apple ') ||
    hay.includes('m1 ') ||
    hay.includes('m2 ') ||
    hay.includes('m3 ') ||
    hay.includes('m4 ') ||
    hay.includes('m5 ') ||
    hay.includes('strix halo') ||
    hay.includes('max+ 395') ||
    hay.includes('8060s') ||
    hay.includes('gb10')
  )
}

function isEdgeOrCpuOnlyRecord(
  item: CustomPresetRecord,
  category?: HardwareCategory
): boolean {
  if (item.mode === 'cpu-only') return true
  const hay = `${item.id ?? ''} ${item.name ?? ''} ${item.components?.cpu ?? ''} ${item.components?.gpu ?? ''} ${item.draft?.rawInput ?? ''}`.toLowerCase()
  if (hay.includes('rpi') || hay.includes('raspberry')) return true
  return category === 'mini' && (item.vramGb ?? 0) <= 0 && !hasExplicitUnifiedSoC(item)
}

function normalizeMode(
  item: CustomPresetRecord,
  category: HardwareCategory | undefined,
  dualGpu: DualGpuConfig | undefined
): HardwareProfile['mode'] {
  if (dualGpu?.enabled) return 'dedicated'

  if (
    (category === 'laptop' || category === 'pc') &&
    item.mode === 'unified' &&
    !hasExplicitUnifiedSoC(item)
  ) {
    return category === 'laptop' ? 'hybrid-offload' : 'dedicated'
  }

  return item.mode ?? 'dedicated'
}

function normalizeComponents(
  item: CustomPresetRecord,
  safeRamGb: number,
  isEdge: boolean
): HardwareComponentsMeta | undefined {
  const raw = item.components
  const draft = item.draft

  const cpu = cleanOptionalText(raw?.cpu)
  const gpu = cleanOptionalText(raw?.gpu)
  const ramType =
    cleanOptionalText(raw?.ramType) ??
    cleanOptionalText(draft?.ramKitLabel) ??
    (typeof draft?.ddr5MtPerSec === 'number' && Number.isFinite(draft.ddr5MtPerSec)
      ? `DDR5-${draft.ddr5MtPerSec} MT/s`
      : undefined)

  const rawRamGb = isEdge
    ? safeRamGb
    : typeof raw?.ramGb === 'number' && Number.isFinite(raw.ramGb) && raw.ramGb > 0
      ? raw.ramGb
      : typeof draft?.ramCapacityGb === 'number' &&
          Number.isFinite(draft.ramCapacityGb) &&
          draft.ramCapacityGb > 0
        ? draft.ramCapacityGb
        : safeRamGb

  if (!cpu && !gpu && !ramType && !raw) return undefined

  return {
    cpu,
    gpu,
    ramType,
    ramGb: rawRamGb
  }
}

function normalizeRecord(item: CustomPresetRecord): CustomPresetRecord {
  const normalizedCategory = item.category ?? item.draft?.category
  const normalizedDualGpu = normalizeDualGpu(item)
  const normalizedMode = normalizeMode(item, normalizedCategory, normalizedDualGpu)
  const isEdge = isEdgeOrCpuOnlyRecord(
    { ...item, mode: normalizedMode },
    normalizedCategory
  )
  const minRam = isEdge ? 1 : MIN_RAM_CAPACITY_GB
  const defaultRam = isEdge ? 4 : MIN_RAM_CAPACITY_GB

  const safeRamGb =
    typeof item.ramGb === 'number' && Number.isFinite(item.ramGb) && item.ramGb > 0
      ? Math.max(minRam, item.ramGb)
      : defaultRam

  const fallbackWatts = normalizedDualGpu ? 750 : isEdge ? 5 : 350
  const safeEstimatedWatts = sanitizeWattsValue(item.estimatedWatts, fallbackWatts)
  const safeTdpWatts =
    typeof item.tdpWatts === 'number'
      ? sanitizeWattsValue(item.tdpWatts, safeEstimatedWatts)
      : item.tdpWatts
  const normalizedComponents = normalizeComponents(item, safeRamGb, isEdge)

  const normalizedDraft = item.draft
    ? {
        ...item.draft,
        category: normalizedCategory ?? item.draft.category,
        ramCapacityGb: isEdge ? safeRamGb : item.draft.ramCapacityGb,
        dualGpuEnabled: Boolean(normalizedDualGpu?.enabled),
        secondaryGpuId: normalizedDualGpu?.secondaryGpuId
      }
    : undefined

  return {
    ...item,
    category: normalizedCategory,
    mode: isEdge && !normalizedDualGpu ? 'cpu-only' : normalizedMode,
    ramGb: safeRamGb,
    estimatedWatts: safeEstimatedWatts,
    tdpWatts: safeTdpWatts,
    dualGpu: normalizedDualGpu,
    components: normalizedComponents,
    draft: normalizedDraft,
    isCustom: true
  }
}

export function loadCustomPresets(): CustomPresetRecord[] {
  if (!import.meta.client) return []
  try {
    const raw = localStorage.getItem(CUSTOM_PRESETS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.map(item => normalizeRecord(item as CustomPresetRecord))
  } catch {
    return []
  }
}

export function saveCustomPresets(list: CustomPresetRecord[]): void {
  if (!import.meta.client) return
  try {
    localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(list.slice(0, MAX_CUSTOM_PRESETS)))
  } catch {
    // Ignora errori di quota o storage non disponibile
  }
}

export function upsertCustomPreset(
  list: CustomPresetRecord[],
  incoming: CustomPresetRecord,
  options?: {
    replaceId?: string
    allowRenameCollision?: boolean
    keepPosition?: boolean
  }
): UpsertPresetResult {
  const cleanName = incoming.name.trim() || 'Custom Rig'
  const normName = normalizePresetName(cleanName)
  const targetId = options?.replaceId || incoming.id || createPresetId(cleanName)

  const conflictWith = list.find(
    item => item.id !== targetId && normalizePresetName(item.name) === normName
  )

  if (conflictWith && !options?.allowRenameCollision) {
    return {
      list,
      saved: normalizeRecord({ ...incoming, id: targetId, name: cleanName }),
      conflictWith
    }
  }

  const record: CustomPresetRecord = normalizeRecord({
    ...incoming,
    id: targetId,
    name: cleanName,
    updatedAt: new Date().toISOString()
  })

  const existingIndex = list.findIndex(item => item.id === targetId)
  let next: CustomPresetRecord[]

  if (existingIndex >= 0) {
    next = [...list]
    if (options?.keepPosition) {
      next[existingIndex] = record
    } else {
      next.splice(existingIndex, 1)
      next = [record, ...next]
    }
  } else {
    next = [record, ...list]
  }

  return {
    list: next.slice(0, MAX_CUSTOM_PRESETS),
    saved: record
  }
}

export function saveAndPersistCustomPreset(
  incoming: CustomPresetRecord,
  options?: {
    replaceId?: string
    allowRenameCollision?: boolean
    keepPosition?: boolean
  }
): UpsertPresetResult {
  const current = loadCustomPresets()
  const result = upsertCustomPreset(current, incoming, options)
  if (!result.conflictWith) {
    saveCustomPresets(result.list)
  }
  return result
}

export function deleteCustomPreset(id: string): CustomPresetRecord[] {
  const next = loadCustomPresets().filter(item => item.id !== id)
  saveCustomPresets(next)
  return next
}

export function loadPresetDraft(): Partial<CustomPresetRecord> | null {
  if (!import.meta.client) return null
  try {
    const raw = localStorage.getItem(CUSTOM_PRESET_DRAFT_KEY)
    return raw ? (JSON.parse(raw) as Partial<CustomPresetRecord>) : null
  } catch {
    return null
  }
}

export function savePresetDraft(draft: Partial<CustomPresetRecord>): void {
  if (!import.meta.client) return
  try {
    localStorage.setItem(CUSTOM_PRESET_DRAFT_KEY, JSON.stringify(draft))
  } catch {
    // Ignora errori di quota o storage non disponibile
  }
}

export function clearPresetDraft(): void {
  if (!import.meta.client) return
  try {
    localStorage.removeItem(CUSTOM_PRESET_DRAFT_KEY)
  } catch {
    // Ignora errori di storage non disponibile
  }
}