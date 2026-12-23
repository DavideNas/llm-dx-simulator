import type { HardwareProfile } from '~/types/simulator'

export const CUSTOM_PRESETS_KEY = 'llm-dx-custom-presets-v1'
export const CUSTOM_PRESET_DRAFT_KEY = 'llm-dx-custom-preset-draft-v1'
export const MAX_CUSTOM_PRESETS = 30

export interface RigDraftSnapshot {
  rawInput?: string
  cpuId?: string
  gpuId?: string
  storageId?: string
  ramKitLabel?: string
  moboLabel?: string
  ddr5MtPerSec?: number
  ramChannels?: number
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

export function loadCustomPresets(): CustomPresetRecord[] {
  if (!import.meta.client) return []
  try {
    const raw = localStorage.getItem(CUSTOM_PRESETS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function saveCustomPresets(list: CustomPresetRecord[]): void {
  if (!import.meta.client) return
  localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(list.slice(0, MAX_CUSTOM_PRESETS)))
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
      saved: { ...incoming, id: targetId, name: cleanName, isCustom: true },
      conflictWith
    }
  }

  const record: CustomPresetRecord = {
    ...incoming,
    id: targetId,
    name: cleanName,
    isCustom: true,
    updatedAt: new Date().toISOString()
  }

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
  localStorage.setItem(CUSTOM_PRESET_DRAFT_KEY, JSON.stringify(draft))
}

export function clearPresetDraft(): void {
  if (!import.meta.client) return
  localStorage.removeItem(CUSTOM_PRESET_DRAFT_KEY)
}