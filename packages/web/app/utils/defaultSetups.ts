import hardwarePresetsJson from '../data/hardwarePresets.json'
import cpusJson from '../data/hardware-db/cpus.json'
import gpusJson from '../data/hardware-db/gpus.json'
import ramJson from '../data/hardware-db/ram.json'
import type { HardwareProfile, MemoryMode } from '~/types/simulator'
import type { RigCategory } from '~/utils/hardwareDb'

export type PresetEditableField = 'variantId' | 'ramGb' | 'estimatedWatts'

export interface PresetVariantDefinition {
  id: string
  label: string
  cpuId?: string | null
  gpuId?: string | null
  ramGb: number
  vramGb?: number
  mtPerSec?: number
  bandwidthGBs?: number
  estimatedWatts?: number
  hint?: string
}

export interface PresetHardwareEntry extends HardwareProfile {
  category?: RigCategory
  formFactor?: 'appliance' | 'modular'
  lockParts?: boolean
  lockTopology?: boolean
  editableFields?: PresetEditableField[]
  cpuId?: string | null
  gpuId?: string | null
  ramId?: string | null
  mtPerSec?: number
  variants?: PresetVariantDefinition[]
  hint?: string
  note?: string
}

export interface CategoryDefaultPreset {
  preset: PresetHardwareEntry
  category: RigCategory
  cpuId: string
  gpuId: string
  ramProfileId: string
  ramGb: number
  mtPerSec: number
  locked: boolean
  editableFields: PresetEditableField[]
  variants: PresetVariantDefinition[]
  allowRamVariantSelection: boolean
  ramCapacityOptions: number[]
}

export interface DefaultSetupDefinition {
  id: string
  name: string
  category: RigCategory
  mode: MemoryMode
  cpuId?: string | null
  gpuId?: string | null
  ramId?: string | null
  ramGb: number
  mtPerSec?: number
  vramGb: number
  vramBandwidthGBs: number
  ramBandwidthGBs: number
  estimatedWatts: number
  lockParts?: boolean
  lockTopology?: boolean
  editableFields?: PresetEditableField[]
  variants?: PresetVariantDefinition[]
  allowRamVariantSelection?: boolean
  ramCapacityOptions?: number[]
  hint?: string
  note?: string
}

export interface ResolvedDefaultSetup {
  definition: DefaultSetupDefinition
  profile: HardwareProfile
  cpuName: string
  gpuName: string
  ramName: string
  locked: boolean
  editableFields: PresetEditableField[]
  variants: PresetVariantDefinition[]
  allowRamVariantSelection: boolean
  ramCapacityOptions: number[]
  hint?: string
}

type CpuRecord = {
  id: string
  name: string
  aliases?: string[]
  categories?: string[]
  tdpWatts?: number
}

type GpuRecord = {
  id: string
  name: string
  aliases?: string[]
  vramGb?: number
  bandwidthGBs?: number
  tdpWatts?: number
}

type RamRecord = {
  id: string
  name: string
  memoryType?: string
  unified?: boolean
  defaultMtPerSec?: number
}

const ALL_CATEGORIES: RigCategory[] = ['pc', 'workstation', 'mac', 'macbook', 'laptop', 'mini']

const RAW_PRESETS = hardwarePresetsJson as PresetHardwareEntry[]
const CPUS = cpusJson as CpuRecord[]
const GPUS = gpusJson as GpuRecord[]
const RAMS = ramJson as RamRecord[]

function isExcludedPreset(entry: PresetHardwareEntry): boolean {
  const hay = `${entry.id ?? ''} ${entry.name ?? ''}`.toLowerCase()
  return hay.includes('proart')
}

function deduplicatePresets(entries: PresetHardwareEntry[]): PresetHardwareEntry[] {
  const seen = new Set<string>()
  const out: PresetHardwareEntry[] = []
  for (const entry of entries) {
    if (!entry?.id || seen.has(entry.id) || isExcludedPreset(entry)) continue
    seen.add(entry.id)
    out.push(entry)
  }
  return out
}

const ALL_PRESETS = deduplicatePresets(RAW_PRESETS)

function isEdgeBoardPreset(entry: PresetHardwareEntry): boolean {
  const hay = `${entry.id} ${entry.name}`.toLowerCase()
  return hay.startsWith('rpi-') || hay.includes('raspberry')
}

function inferCategory(entry: PresetHardwareEntry): RigCategory {
  if (entry.category) return entry.category
  const id = entry.id.toLowerCase()
  const name = entry.name.toLowerCase()
  if (
    id.startsWith('rpi-') ||
    name.includes('raspberry') ||
    id.includes('jetson') ||
    name.includes('jetson') ||
    id.includes('strix-halo') ||
    id.includes('gb10') ||
    id.includes('dgx-spark') ||
    id.includes('ascent-gx10') ||
    id.includes('olares')
  ) {
    return 'mini'
  }
  if (name.includes('macbook')) return 'macbook'
  if (name.includes('mac ')) return 'mac'
  if (name.includes('laptop')) return 'laptop'
  if (id.includes('workstation') || name.includes('workstation') || name.includes('epyc') || name.includes('threadripper')) {
    return 'workstation'
  }
  return 'pc'
}

function matchCpuId(entry: PresetHardwareEntry, category: RigCategory): string {
  if (entry.cpuId !== undefined) return entry.cpuId ?? ''
  const hay = `${entry.id} ${entry.name}`.toLowerCase()
  if (hay.includes('olares')) {
    return CPUS.find(c => c.id === 'intel-core-ultra-9-275hx')?.id ?? ''
  }
  if (hay.includes('epyc')) {
    return CPUS.find(c => c.id === 'epyc-9654')?.id ?? ''
  }
  if (hay.includes('threadripper')) {
    return CPUS.find(c => c.id === 'threadripper-7960x')?.id ?? ''
  }
  if (hay.includes('max+ 395') || hay.includes('strix-halo')) {
    return CPUS.find(c => c.id === 'ryzen-ai-max-plus-395')?.id ?? ''
  }
  if (hay.includes('gb10') || hay.includes('dgx spark') || hay.includes('ascent gx10')) {
    return CPUS.find(c => c.id === 'nvidia-gb10')?.id ?? 'nvidia-gb10'
  }
  if (hay.includes('m4 max')) {
    return CPUS.find(c => c.id === 'apple-m4-max')?.id ?? ''
  }
  if (category === 'mini' && hay.includes('raspberry')) {
    return ''
  }
  const byAlias = CPUS.find(c =>
    (c.aliases ?? []).some(a => a.length >= 4 && hay.includes(a.toLowerCase()))
  )
  return byAlias?.id ?? ''
}

function matchGpuId(entry: PresetHardwareEntry, category: RigCategory): string {
  if (entry.gpuId !== undefined) return entry.gpuId ?? ''
  const hay = `${entry.id} ${entry.name}`.toLowerCase()
  if (hay.includes('olares') || hay.includes('5090')) {
    return GPUS.find(g => g.id === 'rtx-5090-laptop-24gb')?.id ?? ''
  }
  if (hay.includes('mi300x') || hay.includes('instinct')) {
    return GPUS.find(g => g.id === 'instinct-mi300x-192gb')?.id ?? ''
  }
  if (hay.includes('rtx pro 6000') || hay.includes('pro 6000')) {
    return GPUS.find(g => g.id === 'rtx-pro-6000-blackwell-ws-96gb')?.id ?? ''
  }
  if (hay.includes('gb10') || hay.includes('dgx spark') || hay.includes('ascent gx10')) {
    return GPUS.find(g => g.id === 'nvidia-gb10-unified')?.id ?? 'nvidia-gb10-unified'
  }
  if (hay.includes('m4 max')) {
    return GPUS.find(g => g.id === 'apple-m4-max-gpu-40c')?.id ?? ''
  }
  if (hay.includes('395') || hay.includes('strix-halo')) {
    return GPUS.find(g => g.id === 'radeon-8060s-unified')?.id ?? ''
  }
  if (category === 'mini' && entry.mode === 'cpu-only') return ''
  return ''
}

function matchRamProfile(entry: PresetHardwareEntry, category: RigCategory) {
  if (entry.ramId) {
    const explicit = RAMS.find(r => r.id === entry.ramId)
    if (explicit) {
      return {
        id: explicit.id,
        mtPerSec: entry.mtPerSec ?? explicit.defaultMtPerSec ?? 6400
      }
    }
  }
  if (entry.mode === 'unified' || category === 'mac' || category === 'macbook' || category === 'mini') {
    const lpddr5x = RAMS.find(r => r.id === 'ram-lpddr5x-unified')
    const lpddr5 = RAMS.find(r => r.id === 'ram-lpddr5-unified')
    const chosen = isEdgeBoardPreset(entry) ? (lpddr5 ?? lpddr5x) : (lpddr5x ?? lpddr5)
    return {
      id: chosen?.id ?? '',
      mtPerSec: entry.mtPerSec ?? chosen?.defaultMtPerSec ?? 6400
    }
  }
  const ddr5 = RAMS.find(r => r.id === 'ram-ddr5-std')
  return {
    id: ddr5?.id ?? '',
    mtPerSec: entry.mtPerSec ?? ddr5?.defaultMtPerSec ?? 5600
  }
}

function resolveEditableFields(entry: PresetHardwareEntry): PresetEditableField[] {
  if (Array.isArray(entry.editableFields)) {
    return [...new Set(entry.editableFields)]
  }
  const fields: PresetEditableField[] = []
  if (entry.variants && entry.variants.length > 1) fields.push('variantId')
  if (isEdgeBoardPreset(entry)) fields.push('ramGb')
  return fields
}

function resolveRamOptions(entry: PresetHardwareEntry, variants: PresetVariantDefinition[]): number[] {
  const fromVariants = variants.map(v => v.ramGb).filter(n => Number.isFinite(n) && n > 0)
  if (fromVariants.length > 1) {
    return [...new Set(fromVariants)].sort((a, b) => a - b)
  }
  if (isEdgeBoardPreset(entry) && !entry.variants?.length) {
    const baseOptions = [4, 8, 16]
    if (entry.ramGb && !baseOptions.includes(entry.ramGb)) {
      return [...baseOptions, entry.ramGb].sort((a, b) => a - b)
    }
    return baseOptions
  }
  return []
}

function resolveCpuDisplayName(entry: PresetHardwareEntry, cpu?: CpuRecord): string {
  if (cpu?.name) return cpu.name
  if (entry.components?.cpu) return entry.components.cpu
  if (entry.lockParts || entry.formFactor === 'appliance') return entry.name
  return 'CPU non specificata'
}

export function getPresetsByCategory(category: RigCategory): CategoryDefaultPreset[] {
  return ALL_PRESETS
    .filter(entry => inferCategory(entry) === category)
    .map((preset) => {
      const cat = inferCategory(preset)
      const ram = matchRamProfile(preset, cat)
      const variants = preset.variants ?? []
      const editableFields = resolveEditableFields(preset)
      const ramOptions = resolveRamOptions(preset, variants)
      const locked = Boolean(preset.lockTopology ?? preset.lockParts)
      const usesVariantSku = editableFields.includes('variantId') && variants.length > 0
      const resolvedMode: MemoryMode =
        isEdgeBoardPreset(preset) && !preset.mode ? 'cpu-only' : preset.mode

      return {
        preset: { ...preset, mode: resolvedMode },
        category: cat,
        cpuId: matchCpuId(preset, cat),
        gpuId: matchGpuId(preset, cat),
        ramProfileId: ram.id,
        ramGb: preset.ramGb,
        mtPerSec: ram.mtPerSec,
        locked,
        editableFields,
        variants,
        allowRamVariantSelection: editableFields.includes('ramGb') && !usesVariantSku,
        ramCapacityOptions: ramOptions
      }
    })
}

export function isDefaultOnlyPreset(entry: PresetHardwareEntry): boolean {
  if (isExcludedPreset(entry)) return true
  if (entry.lockTopology || entry.formFactor === 'appliance') return true
  const cat = inferCategory(entry)
  return cat === 'laptop' || cat === 'mini' || cat === 'mac' || cat === 'macbook' || cat === 'workstation'
}

export function applyPresetVariant(
  setup: ResolvedDefaultSetup,
  overrides?: { variantId?: string; ramGb?: number; estimatedWatts?: number }
): ResolvedDefaultSetup {
  const variants = setup.variants
  const chosenVariant = overrides?.variantId
    ? variants.find(v => v.id === overrides.variantId)
    : undefined

  const nextCpuId = chosenVariant?.cpuId ?? setup.definition.cpuId ?? ''
  const nextGpuId =
    chosenVariant?.gpuId !== undefined
      ? (chosenVariant.gpuId ?? '')
      : (setup.definition.gpuId ?? '')
  const cpu = CPUS.find(c => c.id === nextCpuId)
  const gpu = GPUS.find(g => g.id === nextGpuId)

  const nextRamGb =
    chosenVariant?.ramGb ??
    (setup.allowRamVariantSelection &&
    overrides?.ramGb &&
    setup.ramCapacityOptions.includes(overrides.ramGb)
      ? overrides.ramGb
      : setup.definition.ramGb)

  const nextBandwidth = chosenVariant?.bandwidthGBs ?? setup.definition.ramBandwidthGBs

  const nextWatts =
    overrides?.estimatedWatts && overrides.estimatedWatts > 0
      ? Math.round(overrides.estimatedWatts)
      : chosenVariant?.estimatedWatts ?? setup.definition.estimatedWatts

  const nextVramGb = chosenVariant?.vramGb ?? gpu?.vramGb ?? setup.definition.vramGb
  const nextVramBw =
    setup.definition.mode === 'unified'
      ? nextBandwidth
      : (gpu?.bandwidthGBs ?? setup.definition.vramBandwidthGBs)

  const nextRamBw =
    setup.definition.mode === 'unified'
      ? nextBandwidth
      : (chosenVariant?.bandwidthGBs ?? setup.definition.ramBandwidthGBs)

  const nextMtPerSec = chosenVariant?.mtPerSec ?? setup.definition.mtPerSec
  const ram = RAMS.find(r => r.id === (setup.definition.ramId ?? ''))
  const nextRamType = ram?.memoryType ?? setup.profile.components?.ramType ?? 'LPDDR5'
  const nextCpuName = cpu?.name ?? chosenVariant?.label ?? setup.cpuName
  const presetHint = setup.definition.hint ?? setup.profile.hint ?? setup.hint
  const resolvedHint = chosenVariant?.hint ?? presetHint

  return {
    ...setup,
    hint: resolvedHint,
    cpuName: nextCpuName,
    gpuName: gpu?.name ?? (setup.definition.mode === 'cpu-only' ? 'Nessuna (CPU/Edge)' : setup.gpuName),
    definition: {
      ...setup.definition,
      cpuId: nextCpuId || null,
      gpuId: nextGpuId || null,
      ramGb: nextRamGb,
      mtPerSec: nextMtPerSec,
      vramGb: nextVramGb,
      vramBandwidthGBs: nextVramBw,
      ramBandwidthGBs: nextRamBw,
      estimatedWatts: nextWatts,
      hint: presetHint
    },
    profile: {
      ...setup.profile,
      activeVariantId: chosenVariant?.id ?? setup.profile.activeVariantId,
      ramGb: nextRamGb,
      vramGb: nextVramGb,
      vramBandwidthGBs: nextVramBw,
      ramBandwidthGBs: nextRamBw,
      estimatedWatts: nextWatts,
      hint: resolvedHint,
      components: {
        cpu: nextCpuName,
        gpu: gpu?.name ?? (setup.definition.mode === 'cpu-only' ? 'Nessuna (CPU/Edge)' : setup.profile.components?.gpu),
        ramType: nextRamType,
        ramGb: nextRamGb
      }
    }
  }
}

export function getDefaultSetupsByCategory(category?: RigCategory): ResolvedDefaultSetup[] {
  const categories = category ? [category] : ALL_CATEGORIES

  return categories.flatMap((cat) =>
    getPresetsByCategory(cat).map((item) => {
      const cpu = CPUS.find(c => c.id === item.cpuId)
      const gpu = GPUS.find(g => g.id === item.gpuId)
      const ram = RAMS.find(r => r.id === item.ramProfileId)

      const resolvedVramGb = gpu?.vramGb ?? item.preset.vramGb
      const resolvedVramBw =
        item.preset.mode === 'unified'
          ? (item.preset.vramBandwidthGBs ?? item.preset.ramBandwidthGBs ?? gpu?.bandwidthGBs ?? 0)
          : (gpu?.bandwidthGBs ?? item.preset.vramBandwidthGBs)
      const resolvedWatts =
        item.preset.estimatedWatts ||
        Math.max(1, (cpu?.tdpWatts ?? 0) + (gpu?.tdpWatts ?? 0))

      const resolvedCpuName = resolveCpuDisplayName(item.preset, cpu)
      const presetHint = item.preset.hint

      const profile: HardwareProfile = {
        ...item.preset,
        id: item.preset.id,
        name: item.preset.name,
        category: item.category,
        mode: item.preset.mode,
        vramGb: resolvedVramGb,
        vramBandwidthGBs: resolvedVramBw,
        ramGb: item.ramGb,
        ramBandwidthGBs: item.preset.ramBandwidthGBs,
        estimatedWatts: resolvedWatts,
        hint: presetHint,
        components: {
          cpu: resolvedCpuName,
          gpu:
            gpu?.name ??
            item.preset.components?.gpu ??
            (item.preset.mode === 'cpu-only' ? 'Nessuna (CPU/Edge)' : 'Integrata / Unificata'),
          ramType: ram?.memoryType ?? item.preset.components?.ramType ?? 'LPDDR5',
          ramGb: item.ramGb
        }
      }

      const definition: DefaultSetupDefinition = {
        id: item.preset.id,
        name: item.preset.name,
        category: item.category,
        mode: item.preset.mode,
        cpuId: item.cpuId || null,
        gpuId: item.gpuId || null,
        ramId: item.ramProfileId || null,
        ramGb: item.ramGb,
        mtPerSec: item.mtPerSec,
        vramGb: resolvedVramGb,
        vramBandwidthGBs: resolvedVramBw,
        ramBandwidthGBs: item.preset.ramBandwidthGBs,
        estimatedWatts: resolvedWatts,
        lockParts: item.locked,
        lockTopology: item.locked,
        editableFields: item.editableFields,
        variants: item.variants,
        allowRamVariantSelection: item.allowRamVariantSelection,
        ramCapacityOptions: item.ramCapacityOptions,
        hint: presetHint,
        note: item.preset.note
      }

      return {
        definition,
        profile,
        cpuName: resolvedCpuName,
        gpuName: profile.components?.gpu ?? '',
        ramName: ram?.name ?? 'Memoria integrata',
        locked: item.locked,
        editableFields: item.editableFields,
        variants: item.variants,
        allowRamVariantSelection: item.allowRamVariantSelection,
        ramCapacityOptions: item.ramCapacityOptions,
        hint: presetHint
      }
    })
  )
}