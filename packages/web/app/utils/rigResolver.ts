import type { HardwareProfile } from '~/types/simulator'
import {
  findCpuDoc,
  findGpuDoc,
  findRamDoc,
  findStorageDoc,
  type CpuDoc,
  type GpuDoc,
  type RamDoc,
  type StorageDoc
} from '~/utils/hardwareDb'

export interface ParsedRigResult {
  raw: string
  cpuQuery?: string
  gpuQuery?: string
  ramGb?: number
  gpuVramGb?: number
  storageGb?: number
  isLaptop: boolean
  matchedCpu?: CpuDoc
  matchedGpu?: GpuDoc
  matchedRam?: RamDoc
  matchedStorage?: StorageDoc
  confidence: {
    cpu: 'exact' | 'alias' | 'missing'
    gpu: 'exact' | 'alias' | 'missing'
    ram: 'exact' | 'missing'
  }
  warnings: string[]
}

function extractGpuVramGb(text: string): number | undefined {
  const match = text.match(
    /\b(?:rtx|gtx|rx|arc|radeon|geforce)[^.\n;]{0,40}?\b(8|12|16|20|24|32|48|64|80|96|128)\s?GB\b/i
  )
  return match ? Number(match[1]) : undefined
}

function extractSystemRamGb(text: string, gpuVramGb?: number): number | undefined {
  const ramLabeledMatch = text.match(
    /\b(8|12|16|24|32|48|64|96|128|192|256|512)\s?GB\b(?=\s*(?:di\s+)?(?:memoria|ram|ddr\d|lpddr|unified))/i
  )
  if (ramLabeledMatch) return Number(ramLabeledMatch[1])

  const allGbMatches = [...text.matchAll(/\b(8|12|16|24|32|48|64|96|128|192|256|512)\s?GB\b/gi)]
    .map(m => Number(m[1]))
    .filter(gb => gb !== gpuVramGb)

  return allGbMatches[0]
}

export function parseAndResolveRig(input: string): ParsedRigResult {
  const cleaned = input.replace(/[™®]/g, '').replace(/\s+/g, ' ').trim()
  const lower = cleaned.toLowerCase()
  const warnings: string[] = []

  const isLaptop = /\b(laptop|notebook|p16|proart|zephyrus|macbook|thinkpad|rog)\b/i.test(cleaned)
  const isUnifiedText = /\b(unified\s+memory|memoria\s+unificata|gb10|dgx\s+spark)\b/i.test(cleaned)

  const cpuMatch = cleaned.match(
    /\b((?:AMD\s+)?Ryzen(?:\s+AI)?\s+[0-9A-Z\s-]+?)(?=\s*,|\s+\d{1,3}\s?GB|\s+(?:GeForce|Radeon|RTX|Arc|Apple)\b|$)/i
  )
  const gpuMatch = cleaned.match(
    /\b((?:NVIDIA\s+)?(?:GeForce\s+)?RTX\s+[0-9]{3,4}(?:\s+Ti)?(?:\s+SUPER)?|NVIDIA\s+GB10(?:\s+Superchip)?|Apple\s+M[1-9](?:\s+(?:Pro|Max|Ultra))?|RX\s+[0-9]{4}(?:\s+XT)?)/i
  )
  const storageMatch = cleaned.match(/\b(256|512)\s?GB\b|\b([1248])\s?TB\b/i)

  const cpuQuery = cpuMatch?.[1]?.trim()
  const gpuQuery = gpuMatch?.[1]?.trim()
  const gpuVramGb = extractGpuVramGb(cleaned)
  const ramGb = extractSystemRamGb(cleaned, gpuVramGb)
  const storageGb = storageMatch
    ? storageMatch[2]
      ? Number(storageMatch[2]) * 1024
      : Number(storageMatch[1])
    : undefined

  const matchedCpu = findCpuDoc(cpuQuery || cleaned) ?? undefined
  const matchedGpu = findGpuDoc(gpuQuery || cleaned, gpuVramGb) ?? undefined
  const ramTopology = matchedCpu?.topology ?? (isUnifiedText ? 'unified' : undefined)
  const matchedRam =
    findRamDoc(cleaned, {
      topology: ramTopology,
      capacityGb: ramGb
    }) ?? undefined
  const matchedStorage = findStorageDoc(cleaned) ?? undefined

  if (gpuQuery && isLaptop && matchedGpu?.isLaptopDefault) {
    warnings.push('GPU mappata su profilo Laptop di default: verifica VRAM e TGP/banda reale del chassis.')
  }
  if (gpuQuery && !matchedGpu) {
    warnings.push(`GPU "${gpuQuery}" non trovata nel DB: seleziona o inserisci VRAM/BW manualmente.`)
  }
  if (!matchedCpu) {
    warnings.push('CPU non rilevata o assente nel DB: verrà usata una stima host modificabile.')
  }
  if (!ramGb) {
    warnings.push('RAM di sistema non rilevata nel testo.')
  }

  return {
    raw: cleaned,
    cpuQuery,
    gpuQuery,
    ramGb,
    gpuVramGb,
    storageGb,
    isLaptop,
    matchedCpu,
    matchedGpu,
    matchedRam,
    matchedStorage,
    confidence: {
      cpu: matchedCpu ? (lower.includes(matchedCpu.name.toLowerCase()) ? 'exact' : 'alias') : 'missing',
      gpu: matchedGpu ? (lower.includes(matchedGpu.name.toLowerCase()) ? 'exact' : 'alias') : 'missing',
      ram: ramGb ? 'exact' : 'missing'
    },
    warnings
  }
}

export function buildHardwareProfileFromRig(
  parsed: ParsedRigResult,
  overrides: {
    vramGb: number
    vramBandwidthGBs: number
    ramGb: number
    ramBandwidthGBs: number
    tdpWatts: number
  }
): HardwareProfile {
  const id = `custom-${Date.now()}`
  const gpuLabel = parsed.matchedGpu?.name ?? parsed.gpuQuery
  const cpuLabel = parsed.matchedCpu?.name ?? parsed.cpuQuery

  const label = gpuLabel && cpuLabel
    ? `${gpuLabel} + ${cpuLabel}`
    : gpuLabel || parsed.raw.slice(0, 48) || 'Custom Rig'

  const isUnified =
    parsed.matchedCpu?.topology === 'unified' ||
    parsed.matchedRam?.topology === 'unified' ||
    parsed.matchedGpu?.memoryType === 'UNIFIED'

  return {
    id,
    name: label,
    mode: isUnified
      ? 'unified'
      : parsed.isLaptop
        ? 'hybrid-offload'
        : 'dedicated',
    vramGb: overrides.vramGb,
    vramBandwidthGBs: overrides.vramBandwidthGBs,
    ramGb: overrides.ramGb,
    ramBandwidthGBs: overrides.ramBandwidthGBs,
    estimatedWatts: overrides.tdpWatts
  }
}