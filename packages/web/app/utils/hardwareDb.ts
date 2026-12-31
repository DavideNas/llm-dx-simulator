import hardwarePresetsJson from '~/data/hardwarePresets.json'
import type { HardwareProfile } from '~/types/simulator'
import cpusJson from '~/data/hardware-db/cpus.json'
import gpusJson from '~/data/hardware-db/gpus.json'
import ramJson from '~/data/hardware-db/ram.json'

export const RIG_CATEGORIES = ['pc', 'workstation', 'mac', 'macbook', 'laptop', 'mini'] as const
export type RigCategory = (typeof RIG_CATEGORIES)[number]

export const MemoryType = {
  DDR4: 'DDR4',
  DDR5: 'DDR5',
  LPDDR5: 'LPDDR5',
  LPDDR5X: 'LPDDR5X'
} as const

export type MemoryType = (typeof MemoryType)[keyof typeof MemoryType]

export type MemoryTopology = 'discrete' | 'unified'

export const MIN_RAM_CAPACITY_GB = 16

export const MEMORY_TYPE_OPTIONS: Array<{
  value: MemoryType
  label: string
  defaultMtPerSec: number
}> = [
  { value: MemoryType.DDR4, label: 'DDR4', defaultMtPerSec: 3200 },
  { value: MemoryType.DDR5, label: 'DDR5', defaultMtPerSec: 5600 },
  { value: MemoryType.LPDDR5, label: 'LPDDR5', defaultMtPerSec: 6400 },
  { value: MemoryType.LPDDR5X, label: 'LPDDR5X', defaultMtPerSec: 8000 }
]

export const MEMORY_TOPOLOGY_OPTIONS: Array<{
  value: MemoryTopology
  label: string
  defaultMtPerSec: number
}> = [
  { value: 'discrete', label: 'Discrete (VRAM + RAM)', defaultMtPerSec: 5600 },
  { value: 'unified', label: 'Unified Memory', defaultMtPerSec: 6400 }
]

export interface GpuDoc {
  id: string
  vendor?: 'amd' | 'nvidia' | 'intel' | 'apple'
  name: string
  aliases: string[]
  categories?: RigCategory[]
  socId?: string
  unified?: boolean
  vramGb: number
  memoryType: 'GDDR6' | 'GDDR6X' | 'GDDR7' | 'HBM3' | 'HBM3E' | 'UNIFIED'
  bandwidthGBs: number
  tdpWatts: number
  isLaptopDefault?: boolean
  priceEur?: number | null
}

export interface CpuDoc {
  id: string
  vendor?: 'amd' | 'intel' | 'apple' | 'nvidia'
  name: string
  aliases: string[]
  categories: RigCategory[]
  socket?: string
  cores?: number
  threads?: number
  topology: MemoryTopology
  supportedMemoryTypes: MemoryType[]
  supportedCapacitiesGb?: number[]
  maxMemoryGb?: number
  supportedMtPerSec?: number[]
  channelsMax: number
  maxMtPerSec?: number
  pcieGen: 4 | 5 | null
  pcieLanes: number
  supportsMultiGpu?: boolean
  multiGpuLanePenalty?: number
  tdpWatts: number
  tflopsFp16Proxy?: number
  isLaptop?: boolean
  priceEur?: number | null
}

export interface RamDoc {
  id: string
  name: string
  aliases?: string[]
  memoryType: MemoryType
  categories: RigCategory[]
  unified: boolean
  mtPerSecOptions: number[]
  capacitiesGb: number[]
  defaultMtPerSec: number
  defaultCapacityGb: number
  tdpWattsPerStick?: number
  ecc?: boolean
  priceEur?: number | null
}

export interface StorageDoc {
  id: string
  name: string
  aliases: string[]
  seqReadGBs: number
}

export interface CompatibleRamOptions {
  profile: RamDoc | null
  mtPerSecOptions: number[]
  capacitiesGb: number[]
  defaultMtPerSec: number
  defaultCapacityGb: number
}

export const CPU_DOCS = cpusJson as CpuDoc[]
export const GPU_DOCS = gpusJson as GpuDoc[]
export const RAM_DOCS = ramJson as RamDoc[]

export const STORAGE_DOCS: StorageDoc[] = [
  {
    id: 'nvme-gen4',
    name: 'NVMe PCIe Gen4 SSD',
    aliases: ['ssd', 'nvme', '1tb', '2tb'],
    seqReadGBs: 7.0
  }
]

const normalize = (s: string) =>
  s.toLowerCase().replace(/™|®|nvidia|geforce/g, ' ').replace(/\s+/g, ' ').trim()

const normalizeMemType = (value: string) => value.trim().toUpperCase()

export function canEnableDualGpu(cpu: CpuDoc | undefined, category: RigCategory): boolean {
  if ((category !== 'pc' && category !== 'workstation') || !cpu) return false
  if (cpu.topology === 'unified') return false
  if (typeof cpu.supportsMultiGpu === 'boolean') return cpu.supportsMultiGpu
  return (cpu.pcieLanes ?? 0) >= 20
}

export function getCompatibleGpus(
  cpu: CpuDoc | undefined,
  gpus: GpuDoc[] = GPU_DOCS,
  category?: RigCategory
): GpuDoc[] {
  const byCategory = category
    ? gpus.filter(g => g.categories?.includes(category))
    : gpus

  if (!cpu) {
    return byCategory
  }

  if (cpu.topology === 'unified') {
    const socMatches = byCategory.filter(g => g.socId === cpu.id)
    if (socMatches.length) return socMatches

    const unifiedInCategory = byCategory.filter(g => Boolean(g.unified))
    if (unifiedInCategory.length) return unifiedInCategory

    return []
  }

  return byCategory.filter(g => !g.unified && !g.socId)
}

export function getCompatibleRamProfiles(
  cpu: CpuDoc | undefined,
  ramProfiles: RamDoc[] = RAM_DOCS,
  category?: RigCategory
): RamDoc[] {
  if (!cpu) return ramProfiles

  const allowedTypes = new Set((cpu.supportedMemoryTypes ?? []).map(normalizeMemType))

  return ramProfiles.filter(ram => {
    const matchesType = allowedTypes.has(normalizeMemType(ram.memoryType))
    const matchesCat = !category || !ram.categories?.length || ram.categories.includes(category)
    const matchesTopology = cpu.topology === 'unified' ? Boolean(ram.unified) : !ram.unified
    return matchesType && matchesCat && matchesTopology
  })
}

export function getCompatibleRamOptions(
  cpu: CpuDoc | undefined,
  profile: RamDoc | undefined,
  options?: { minCapacityGb?: number }
): CompatibleRamOptions {
  const minCap = Math.max(1, options?.minCapacityGb ?? MIN_RAM_CAPACITY_GB)

  if (!cpu || !profile) {
    return {
      profile: profile ?? null,
      mtPerSecOptions: profile?.mtPerSecOptions ?? [],
      capacitiesGb: (profile?.capacitiesGb ?? []).filter(cap => cap >= minCap),
      defaultMtPerSec: profile?.defaultMtPerSec ?? 3200,
      defaultCapacityGb: Math.max(minCap, profile?.defaultCapacityGb ?? 32)
    }
  }

  const cpuMtSet = cpu.supportedMtPerSec?.length ? new Set(cpu.supportedMtPerSec) : null
  const mtPerSecOptions = profile.mtPerSecOptions.filter(mt =>
    cpuMtSet ? cpuMtSet.has(mt) : cpu.maxMtPerSec ? mt <= cpu.maxMtPerSec : true
  )

  const cpuCapSet =
    !profile.ecc && cpu.supportedCapacitiesGb?.length
      ? new Set(cpu.supportedCapacitiesGb)
      : null
  const capacitiesGb = profile.capacitiesGb.filter(cap => {
    if (cap < minCap) return false
    if (cpuCapSet) return cpuCapSet.has(cap)
    if (typeof cpu.maxMemoryGb === 'number') return cap <= cpu.maxMemoryGb
    return true
  })

  const finalMtOptions = mtPerSecOptions.length ? mtPerSecOptions : profile.mtPerSecOptions
  const finalCaps = capacitiesGb.length
    ? capacitiesGb
    : [Math.max(minCap, profile.defaultCapacityGb)]

  const defaultMtPerSec = finalMtOptions.includes(profile.defaultMtPerSec)
    ? profile.defaultMtPerSec
    : finalMtOptions[0]

  const defaultCapacityGb = finalCaps.includes(profile.defaultCapacityGb)
    ? profile.defaultCapacityGb
    : finalCaps[0]

  return {
    profile,
    mtPerSecOptions: finalMtOptions,
    capacitiesGb: finalCaps,
    defaultMtPerSec,
    defaultCapacityGb
  }
}

export function findGpuDoc(rawText: string, explicitVramGb?: number): GpuDoc | null {
  const text = normalize(rawText)
  const candidates = GPU_DOCS.filter(doc =>
    [doc.name, ...doc.aliases].some(alias => text.includes(normalize(alias)))
  )
  if (!candidates.length) return null
  if (explicitVramGb) {
    return candidates.find(c => c.vramGb === explicitVramGb) ?? candidates[0]
  }
  return candidates[0]
}

export function findCpuDoc(rawText: string): CpuDoc | null {
  const text = normalize(rawText)
  return (
    CPU_DOCS.find(doc =>
      [doc.name, ...(doc.aliases ?? [])].some(alias => text.includes(normalize(alias)))
    ) ?? null
  )
}

export function findRamDoc(
  rawText: string,
  options?: { topology?: MemoryTopology; capacityGb?: number; memoryType?: MemoryType }
): RamDoc | null {
  const text = normalize(rawText)

  let pool = RAM_DOCS
  if (options?.topology) {
    const isUnified = options.topology === 'unified'
    pool = pool.filter(doc => doc.unified === isUnified)
  }
  if (options?.memoryType) {
    const target = normalizeMemType(options.memoryType)
    const typed = pool.filter(doc => normalizeMemType(doc.memoryType) === target)
    if (typed.length) pool = typed
  }

  const candidates = pool.filter(doc =>
    [doc.name, ...(doc.aliases ?? [])].some(alias => text.includes(normalize(alias)))
  )

  if (candidates.length) {
    if (options?.capacityGb) {
      return candidates.find(c => c.capacitiesGb.includes(options.capacityGb!)) ?? candidates[0]
    }
    return candidates[0]
  }

  if (options?.topology === 'unified' && options?.capacityGb) {
    return (
      RAM_DOCS.find(c => c.unified && c.capacitiesGb.includes(options.capacityGb!)) ?? null
    )
  }

  return pool[0] ?? null
}

export function findStorageDoc(rawText: string): StorageDoc | null {
  const text = normalize(rawText)
  return (
    STORAGE_DOCS.find(doc =>
      doc.aliases.some(alias => text.includes(normalize(alias)))
    ) ?? null
  )
}

export function getBaseHardwarePresets(): HardwareProfile[] {
  return hardwarePresetsJson as HardwareProfile[]
}