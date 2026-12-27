import hardwarePresetsJson from '../data/hardwarePresets.json'
import cpusJson from '../data/hardware-db/cpus.json'
import gpusJson from '../data/hardware-db/gpus.json'
import ramJson from '../data/hardware-db/ram.json'
import type { HardwareProfile, MemoryMode } from '~/types/simulator'
import type { RigCategory } from '~/utils/hardwareDb'

export interface PresetHardwareEntry extends HardwareProfile {
  category?: RigCategory
  lockParts?: boolean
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
  /** Consente di cambiare la capacità RAM (es. 4 / 8 / 16 GB) pur mantenendo CPU/GPU vincolate */
  allowRamVariantSelection: boolean
  /** Capacità RAM ammesse per il preset (se vuoto, usa i vincoli standard del database) */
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
  allowRamVariantSelection?: boolean
  ramCapacityOptions?: number[]
  note?: string
}

export interface ResolvedDefaultSetup {
  definition: DefaultSetupDefinition
  profile: HardwareProfile
  cpuName: string
  gpuName: string
  ramName: string
  locked: boolean
  allowRamVariantSelection: boolean
  ramCapacityOptions: number[]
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

const ALL_CATEGORIES: RigCategory[] = ['pc', 'mac', 'macbook', 'laptop', 'mini']

const ALL_PRESETS = hardwarePresetsJson as PresetHardwareEntry[]
const CPUS = cpusJson as CpuRecord[]
const GPUS = gpusJson as GpuRecord[]
const RAMS = ramJson as RamRecord[]

function isEdgeBoardPreset(entry: PresetHardwareEntry): boolean {
  const hay = `${entry.id} ${entry.name}`.toLowerCase()
  return hay.startsWith('rpi-') || hay.includes('raspberry')
}

function inferCategory(entry: PresetHardwareEntry): RigCategory {
  if (entry.category) return entry.category
  const id = entry.id.toLowerCase()
  const name = entry.name.toLowerCase()
  if (id.startsWith('rpi-') || name.includes('raspberry') || id.includes('strix-halo')) return 'mini'
  if (name.includes('macbook')) return 'macbook'
  if (name.includes('mac ')) return 'mac'
  if (name.includes('laptop') || name.includes('proart')) return 'laptop'
  return 'pc'
}

function matchCpuId(entry: PresetHardwareEntry, category: RigCategory): string {
  const hay = `${entry.id} ${entry.name}`.toLowerCase()
  if (hay.includes('max+ 395') || hay.includes('strix-halo')) {
    return CPUS.find(c => c.id === 'ryzen-ai-max-plus-395')?.id ?? ''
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
  const hay = `${entry.id} ${entry.name}`.toLowerCase()
  if (hay.includes('5070 ti')) {
    return GPUS.find(g => g.id === 'rtx-5070-ti-laptop-12gb')?.id ?? ''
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
  if (entry.mode === 'unified' || category === 'mac' || category === 'macbook' || category === 'mini') {
    const lpddr5x = RAMS.find(r => r.id === 'ram-lpddr5x-unified')
    const lpddr5 = RAMS.find(r => r.id === 'ram-lpddr5-unified')
    const chosen = entry.id.startsWith('rpi-') ? (lpddr5 ?? lpddr5x) : (lpddr5x ?? lpddr5)
    return {
      id: chosen?.id ?? '',
      mtPerSec: chosen?.defaultMtPerSec ?? 6400
    }
  }
  const ddr5 = RAMS.find(r => r.id === 'ram-ddr5-std')
  return {
    id: ddr5?.id ?? '',
    mtPerSec: ddr5?.defaultMtPerSec ?? 5600
  }
}

function getEdgeRamOptions(entry: PresetHardwareEntry): number[] {
  if (!isEdgeBoardPreset(entry)) return []
  const baseOptions = [4, 8, 16]
  if (entry.ramGb && !baseOptions.includes(entry.ramGb)) {
    return [...baseOptions, entry.ramGb].sort((a, b) => a - b)
  }
  return baseOptions
}

export function getPresetsByCategory(category: RigCategory): CategoryDefaultPreset[] {
  return ALL_PRESETS
    .filter(entry => inferCategory(entry) === category)
    .map((preset) => {
      const cat = inferCategory(preset)
      const ram = matchRamProfile(preset, cat)
      const edgeBoard = isEdgeBoardPreset(preset)
      const ramOptions = getEdgeRamOptions(preset)

      return {
        preset,
        category: cat,
        cpuId: matchCpuId(preset, cat),
        gpuId: matchGpuId(preset, cat),
        ramProfileId: ram.id,
        ramGb: preset.ramGb,
        mtPerSec: ram.mtPerSec,
        locked: Boolean(preset.lockParts),
        allowRamVariantSelection: edgeBoard,
        ramCapacityOptions: ramOptions
      }
    })
}

export function isDefaultOnlyPreset(entry: PresetHardwareEntry): boolean {
  const cat = inferCategory(entry)
  return cat === 'laptop' || cat === 'mini' || cat === 'mac' || cat === 'macbook'
}

export function getDefaultSetupsByCategory(category?: RigCategory): ResolvedDefaultSetup[] {
  const categories = category ? [category] : ALL_CATEGORIES

  return categories.flatMap((cat) =>
    getPresetsByCategory(cat).map((item) => {
      const cpu = CPUS.find(c => c.id === item.cpuId)
      const gpu = GPUS.find(g => g.id === item.gpuId)
      const ram = RAMS.find(r => r.id === item.ramProfileId)

      const resolvedVramGb = gpu?.vramGb ?? item.preset.vramGb
      const resolvedVramBw = gpu?.bandwidthGBs ?? item.preset.vramBandwidthGBs
      const resolvedWatts =
        item.preset.estimatedWatts ||
        Math.max(1, (cpu?.tdpWatts ?? 0) + (gpu?.tdpWatts ?? 0))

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
        components: {
          cpu: cpu?.name ?? item.preset.components?.cpu ?? item.preset.name,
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
        allowRamVariantSelection: item.allowRamVariantSelection,
        ramCapacityOptions: item.ramCapacityOptions,
        note: item.preset.note
      }

      return {
        definition,
        profile,
        cpuName: profile.components?.cpu ?? item.preset.name,
        gpuName: profile.components?.gpu ?? '',
        ramName: ram?.name ?? 'Memoria integrata',
        locked: item.locked,
        allowRamVariantSelection: item.allowRamVariantSelection,
        ramCapacityOptions: item.ramCapacityOptions
      }
    })
  )
}