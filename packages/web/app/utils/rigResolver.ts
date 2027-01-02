import type { DualGpuConfig, HardwareCategory, HardwareProfile } from '~/types/simulator'
import {
  GPU_DOCS,
  MIN_RAM_CAPACITY_GB,
  canEnableDualGpu,
  findCpuDoc,
  findGpuDoc,
  findRamDoc,
  findStorageDoc,
  type CpuDoc,
  type GpuDoc,
  type RamDoc,
  type RigCategory,
  type StorageDoc
} from '~/utils/hardwareDb'

export interface ParsedRigResult {
  raw: string
  category: RigCategory
  cpuQuery?: string
  gpuQuery?: string
  secondaryGpuQuery?: string
  ramGb?: number
  gpuVramGb?: number
  storageGb?: number
  isLaptop: boolean
  matchedCpu?: CpuDoc
  matchedGpu?: GpuDoc
  matchedSecondaryGpu?: GpuDoc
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
    /\b(?:rtx(?:\s+pro)?|gtx|rx|arc|radeon(?:\s+ai\s+pro)?|geforce|instinct(?:\s+mi)?|mi)[^.\n;]{0,48}?\b(8|12|16|20|24|32|48|64|80|96|128|192|256)\s?GB\b/i
  )
  return match ? Number(match[1]) : undefined
}

function extractSystemRamGb(text: string, gpuVramGb?: number): number | undefined {
  const ramLabeledMatch = text.match(
    /\b(16|24|32|48|64|96|128|192|256|512)\s?GB\b(?=\s*(?:di\s+)?(?:memoria|ram|ddr\d|lpddr|unified))/i
  )
  if (ramLabeledMatch) return Number(ramLabeledMatch[1])

  const allGbMatches = [...text.matchAll(/\b(16|24|32|48|64|96|128|192|256|512)\s?GB\b/gi)]
    .map(m => Number(m[1]))
    .filter(gb => gb !== gpuVramGb)

  return allGbMatches[0]
}

function inferCategory(cleaned: string, matchedCpu?: CpuDoc): RigCategory {
  if (/\bmacbook\b/i.test(cleaned)) return 'macbook'
  if (/\b(mac\s+(studio|mini|pro)|imac)\b/i.test(cleaned)) return 'mac'
  if (/\b(mini\s*pc|minisforum|beelink|dgx\s+spark|gb10|raspberry|rpi)\b/i.test(cleaned)) return 'mini'
  if (/\b(laptop|notebook|p16|proart|zephyrus|thinkpad|rog)\b/i.test(cleaned)) return 'laptop'
  if (
    /\b(workstation|epyc|threadripper|rtx\s+pro|radeon\s+ai\s+pro|instinct\s+mi|mi300x|mi325x)\b/i.test(
      cleaned
    )
  ) {
    return 'workstation'
  }

  if (matchedCpu?.categories?.length) {
    if (matchedCpu.categories.includes('pc')) return 'pc'
    return matchedCpu.categories[0]
  }
  return 'pc'
}

export function parseAndResolveRig(input: string): ParsedRigResult {
  const cleaned = input.replace(/[™®]/g, '').replace(/\s+/g, ' ').trim()
  const lower = cleaned.toLowerCase()
  const warnings: string[] = []

  const isUnifiedText = /\b(unified\s+memory|memoria\s+unificata|gb10|dgx\s+spark)\b/i.test(cleaned)

  const cpuMatch = cleaned.match(
    /\b((?:AMD\s+)?(?:Ryzen(?:\s+AI)?\s+[0-9A-Z\s-]+?|EPYC\s+[0-9A-Z-]+|Threadripper\s+[0-9A-Z-]+)|Apple\s+M[1-5](?:\s+(?:Pro|Max|Ultra))?|Intel\s+Core(?:\s+Ultra)?\s+(?:i[3579]-)?[0-9A-Z-]+|NVIDIA\s+GB10(?:\s+Superchip)?)(?=\s*,|\s+\d{1,3}\s?GB|\s+(?:GeForce|Radeon|RTX|Arc|Apple|Instinct)\b|$)/i
  )
  const gpuMatch = cleaned.match(
    /\b((?:NVIDIA\s+)?(?:GeForce\s+)?RTX(?:\s+PRO)?\s+[0-9]{3,4}(?:\s+Blackwell)?(?:\s+(?:Workstation|Max-Q|Server|Ti|SUPER))?|(?:AMD\s+)?Radeon\s+AI\s+PRO\s+[A-Z0-9-]+|(?:AMD\s+)?Instinct\s+MI[0-9A-Z]+|NVIDIA\s+GB10(?:\s+Superchip)?|Apple\s+M[1-5](?:\s+(?:Pro|Max|Ultra))?|RX\s+[0-9]{4}(?:\s+XT)?)/i
  )
  const dualGpuMatch = /\b(dual\s+gpu|2x\s+(?:rtx|rx|mi\d+)|sli|nvlink)\b/i.test(cleaned)
  const storageMatch = cleaned.match(/\b(256|512)\s?GB\b|\b([1248])\s?TB\b/i)

  const cpuQuery = cpuMatch?.[1]?.trim()
  const gpuQuery = gpuMatch?.[1]?.trim()
  const gpuVramGb = extractGpuVramGb(cleaned)
  const rawRamGb = extractSystemRamGb(cleaned, gpuVramGb)
  const ramGb = rawRamGb ? Math.max(MIN_RAM_CAPACITY_GB, rawRamGb) : undefined
  const storageGb = storageMatch
    ? storageMatch[2]
      ? Number(storageMatch[2]) * 1024
      : Number(storageMatch[1])
    : undefined

  const matchedCpu = findCpuDoc(cpuQuery || cleaned) ?? undefined
  const category = inferCategory(cleaned, matchedCpu)
  const isLaptop = category === 'laptop' || category === 'macbook' || Boolean(matchedCpu?.isLaptop)

  const matchedGpu = findGpuDoc(gpuQuery || cleaned, gpuVramGb) ?? undefined
  const canDual = canEnableDualGpu(matchedCpu, category)
  const matchedSecondaryGpu =
    dualGpuMatch && canDual && matchedGpu
      ? GPU_DOCS.find(g => g.id === matchedGpu.id) ?? matchedGpu
      : undefined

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
  if (dualGpuMatch && !canDual) {
    warnings.push('Dual GPU non supportata per questa categoria o topologia CPU.')
  }
  if (!matchedCpu) {
    warnings.push('CPU non rilevata o assente nel DB: verrà usata una stima host modificabile.')
  }
  if (!ramGb) {
    warnings.push('RAM di sistema non rilevata nel testo.')
  }

  return {
    raw: cleaned,
    category,
    cpuQuery,
    gpuQuery,
    secondaryGpuQuery: matchedSecondaryGpu?.name,
    ramGb,
    gpuVramGb,
    storageGb,
    isLaptop,
    matchedCpu,
    matchedGpu,
    matchedSecondaryGpu,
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
    category?: HardwareCategory
    secondaryGpu?: GpuDoc
  }
): HardwareProfile {
  const id = `custom-${Date.now()}`
  const gpuLabel = parsed.matchedGpu?.name ?? parsed.gpuQuery
  const cpuLabel = parsed.matchedCpu?.name ?? parsed.cpuQuery

  const secondary = overrides.secondaryGpu ?? parsed.matchedSecondaryGpu
  const dualGpu: DualGpuConfig | undefined = secondary
    ? {
        enabled: true,
        secondaryGpuId: secondary.id,
        secondaryGpuName: secondary.name,
        secondaryVramGb: secondary.vramGb,
        secondaryBandwidthGBs: secondary.bandwidthGBs,
        secondaryTdpWatts: secondary.tdpWatts
      }
    : undefined

  const baseLabel = gpuLabel && cpuLabel
    ? `${gpuLabel} + ${cpuLabel}`
    : gpuLabel || parsed.raw.slice(0, 48) || 'Custom Rig'

  const label = dualGpu?.enabled ? `2x ${baseLabel}` : baseLabel
  const category = overrides.category ?? parsed.category

  const isEdgeCpuOnly =
    category === 'mini' &&
    overrides.vramGb <= 0 &&
    !parsed.matchedGpu &&
    !parsed.matchedCpu

  const isUnified =
    !isEdgeCpuOnly &&
    (parsed.matchedCpu?.topology === 'unified' ||
      parsed.matchedRam?.unified ||
      parsed.matchedGpu?.memoryType === 'UNIFIED' ||
      parsed.matchedGpu?.unified)

  const rawRamGb =
    typeof overrides.ramGb === 'number' && Number.isFinite(overrides.ramGb) && overrides.ramGb > 0
      ? overrides.ramGb
      : MIN_RAM_CAPACITY_GB

  const safeRamGb = isEdgeCpuOnly
    ? Math.max(1, rawRamGb)
    : rawRamGb < MIN_RAM_CAPACITY_GB && category === 'mini'
      ? Math.max(1, rawRamGb)
      : Math.max(MIN_RAM_CAPACITY_GB, rawRamGb)

  return {
    id,
    name: label,
    category,
    mode: isEdgeCpuOnly
      ? 'cpu-only'
      : isUnified
        ? 'unified'
        : parsed.isLaptop
          ? 'hybrid-offload'
          : 'dedicated',
    vramGb: overrides.vramGb,
    vramBandwidthGBs: overrides.vramBandwidthGBs,
    ramGb: safeRamGb,
    ramBandwidthGBs: overrides.ramBandwidthGBs,
    estimatedWatts: overrides.tdpWatts,
    dualGpu
  }
}