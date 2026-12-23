import hardwarePresetsJson from '~/data/hardwarePresets.json'
import type { HardwareProfile } from '~/types/simulator'
import cpusJson from '~/data/hardware-db/cpus.json'
import gpusJson from '~/data/hardware-db/gpus.json'
import ramJson from '~/data/hardware-db/ram.json'

export const MemoryType = {
  DDR4: 'DDR4',
  DDR5: 'DDR5',
  LPDDR5X: 'LPDDR5X'
} as const

export type MemoryType = (typeof MemoryType)[keyof typeof MemoryType]

export type MemoryTopology = 'discrete' | 'unified'

export const MEMORY_TYPE_OPTIONS: Array<{
  value: MemoryType
  label: string
  defaultMtPerSec: number
}> = [
  { value: MemoryType.DDR4, label: 'DDR4', defaultMtPerSec: 3200 },
  { value: MemoryType.DDR5, label: 'DDR5', defaultMtPerSec: 5600 },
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
  vramGb: number
  memoryType: 'GDDR6' | 'GDDR6X' | 'GDDR7' | 'HBM3' | 'UNIFIED'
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
  socket?: string
  cores?: number
  threads?: number
  topology: MemoryTopology
  supportedMemoryTypes: MemoryType[]
  channelsMax: number
  maxMtPerSec?: number
  pcieGen: 4 | 5 | null
  pcieLanes: number
  tdpWatts: number
  tflopsFp16Proxy?: number
  isLaptop?: boolean
  priceEur?: number | null
}

export interface RamDoc {
  id: string
  name: string
  aliases: string[]
  topology: MemoryTopology
  memoryType: MemoryType
  capacityGb: number
  sticks: number
  channels: number
  mtPerSec: number
  bandwidthGBs: number
  ecc?: boolean
  socOnly?: boolean
  priceEur?: number | null
}

export interface StorageDoc {
  id: string
  name: string
  aliases: string[]
  seqReadGBs: number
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
      [doc.name, ...doc.aliases].some(alias => text.includes(normalize(alias)))
    ) ?? null
  )
}

export function findRamDoc(
  rawText: string,
  options?: { topology?: MemoryTopology; capacityGb?: number }
): RamDoc | null {
  const text = normalize(rawText)

  const pool = options?.topology
    ? RAM_DOCS.filter(doc => doc.topology === options.topology)
    : RAM_DOCS

  const candidates = (pool.length ? pool : RAM_DOCS).filter(doc =>
    [doc.name, ...doc.aliases].some(alias => text.includes(normalize(alias)))
  )

  if (candidates.length) {
    if (options?.capacityGb) {
      return candidates.find(c => c.capacityGb === options.capacityGb) ?? candidates[0]
    }
    return candidates[0]
  }

  if (options?.topology === 'unified' && options?.capacityGb) {
    return RAM_DOCS.find(c => c.topology === 'unified' && c.capacityGb === options.capacityGb) ?? null
  }

  return null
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