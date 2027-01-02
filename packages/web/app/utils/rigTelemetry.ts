import type { HardwareProfile } from '~/types/simulator'
import { MIN_RAM_CAPACITY_GB, type GpuDoc } from '~/utils/hardwareDb'
import type { ParsedRigResult } from '~/utils/rigResolver'

export interface DerivedTelemetry {
  name: string
  mode: HardwareProfile['mode']
  vramGb: number
  vramBandwidthGBs: number
  ramGb: number
  ramBandwidthGBs: number
  estimatedWatts: number
  sources: {
    vram: 'db' | 'text' | 'fallback'
    vramBw: 'db' | 'fallback'
    ram: 'db' | 'text' | 'fallback'
    ramBw: 'db' | 'estimated'
    watts: 'db' | 'estimated'
  }
  notes: string[]
}

function toFiniteNumber(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return fallback
}

function isEdgeCpuOnlyRig(
  parsed: ParsedRigResult,
  manualMode: HardwareProfile['mode'] | undefined,
  vramGb: number,
  isUnified: boolean
): boolean {
  if (manualMode === 'cpu-only') return true
  if (!isUnified && vramGb <= 0 && (parsed.category === 'mini' || /rpi|raspberry/i.test(parsed.raw))) {
    return true
  }
  return false
}

export function deriveTelemetryFromRig(
  parsed: ParsedRigResult,
  options?: {
    ramChannels?: number
    ddr5MtPerSec?: number
    ramCapacityGb?: number
    manualMode?: HardwareProfile['mode']
    secondaryGpu?: GpuDoc | null
  }
): DerivedTelemetry {
  const notes: string[] = []
  const gpu = parsed.matchedGpu
  const cpu = parsed.matchedCpu
  const ram = parsed.matchedRam

  const isUnified =
    cpu?.topology === 'unified' ||
    Boolean(ram?.unified) ||
    gpu?.memoryType === 'UNIFIED' ||
    Boolean(gpu?.unified)

  const secondaryGpu =
    !isUnified && options?.secondaryGpu !== undefined
      ? options.secondaryGpu
      : !isUnified
        ? parsed.matchedSecondaryGpu
        : undefined

  // 1. VRAM & Bandwidth VRAM
  const baseVramGb = gpu?.vramGb ?? parsed.gpuVramGb ?? 0
  const extraVramGb = secondaryGpu ? toFiniteNumber(secondaryGpu.vramGb, 0) : 0
  const vramGb = Math.max(0, toFiniteNumber(baseVramGb, 0) + extraVramGb)

  const vramSource: DerivedTelemetry['sources']['vram'] = gpu
    ? 'db'
    : parsed.gpuVramGb
      ? 'text'
      : 'fallback'

  const vramBandwidthGBs = Math.max(
    0,
    toFiniteNumber(gpu?.bandwidthGBs, vramGb > 0 ? 256 : 0)
  )
  const vramBwSource: DerivedTelemetry['sources']['vramBw'] =
    gpu && typeof gpu.bandwidthGBs === 'number' && Number.isFinite(gpu.bandwidthGBs)
      ? 'db'
      : 'fallback'

  // 2. Modalità memoria (calcolata prima del clamp RAM per rispettare edge/cpu-only)
  const mode: HardwareProfile['mode'] =
    options?.manualMode ??
    (isUnified
      ? 'unified'
      : vramGb === 0
        ? 'cpu-only'
        : parsed.isLaptop
          ? 'hybrid-offload'
          : 'dedicated')

  const isEdgeCpuOnly = isEdgeCpuOnlyRig(parsed, options?.manualMode, vramGb, isUnified)
  const minRamGb = isEdgeCpuOnly ? 1 : MIN_RAM_CAPACITY_GB
  const defaultRamGb = isEdgeCpuOnly ? 4 : 32

  // 3. RAM di sistema & Banda RAM
  const candidateRamGb =
    options?.ramCapacityGb ?? parsed.ramGb ?? ram?.defaultCapacityGb ?? defaultRamGb
  const ramGb = Math.max(minRamGb, toFiniteNumber(candidateRamGb, defaultRamGb))

  const ramSource: DerivedTelemetry['sources']['ram'] = ram
    ? 'db'
    : parsed.ramGb
      ? 'text'
      : 'fallback'

  const dbChannels = toFiniteNumber(cpu?.channelsMax, isUnified ? 8 : 2)
  const optChannels = toFiniteNumber(options?.ramChannels, dbChannels)
  const channels = Math.max(1, Math.min(dbChannels, optChannels))
  const mtPerSec = Math.max(
    800,
    toFiniteNumber(options?.ddr5MtPerSec ?? ram?.defaultMtPerSec, 5600)
  )

  const hasExplicitRamParams =
    typeof options?.ddr5MtPerSec === 'number' || typeof options?.ramChannels === 'number'

  const formulaRamBandwidthGBs = Number(((mtPerSec * 8 * channels) / 1000).toFixed(1))
  const ramBandwidthGBs =
    isUnified && vramBandwidthGBs > 0
      ? Math.max(vramBandwidthGBs, formulaRamBandwidthGBs)
      : formulaRamBandwidthGBs

  const ramBwSource: DerivedTelemetry['sources']['ramBw'] =
    isUnified && vramBwSource === 'db'
      ? 'db'
      : ram && !hasExplicitRamParams
        ? 'db'
        : 'estimated'

  // 4. Potenza (TDP) con sanitizzazione rigorosa
  const gpuFallbackWatts = isUnified ? 0 : vramGb > 0 ? 150 : 0
  const cpuFallbackWatts = isEdgeCpuOnly ? 5 : isUnified ? 140 : parsed.isLaptop ? 45 : 95

  const hasDbGpuWatts =
    typeof gpu?.tdpWatts === 'number' && Number.isFinite(gpu.tdpWatts) && gpu.tdpWatts >= 0
  const hasDbCpuWatts =
    typeof cpu?.tdpWatts === 'number' && Number.isFinite(cpu.tdpWatts) && cpu.tdpWatts > 0

  const gpuWatts = hasDbGpuWatts ? gpu.tdpWatts : gpuFallbackWatts
  const secondaryGpuWatts =
    secondaryGpu && typeof secondaryGpu.tdpWatts === 'number' && Number.isFinite(secondaryGpu.tdpWatts)
      ? Math.max(0, secondaryGpu.tdpWatts)
      : 0
  const cpuWatts = hasDbCpuWatts ? cpu.tdpWatts : cpuFallbackWatts

  const estimatedWatts = Math.max(1, Math.round(gpuWatts + secondaryGpuWatts + cpuWatts))

  const wattsSource: DerivedTelemetry['sources']['watts'] = isUnified
    ? hasDbCpuWatts
      ? 'db'
      : 'estimated'
    : mode === 'cpu-only'
      ? hasDbCpuWatts
        ? 'db'
        : 'estimated'
      : hasDbGpuWatts && hasDbCpuWatts
        ? 'db'
        : 'estimated'

  if (!gpu && parsed.gpuQuery && !isUnified) {
    notes.push(`GPU "${parsed.gpuQuery}" non nel DB: banda VRAM stimata.`)
  }
  if (gpu && !hasDbGpuWatts && !isUnified) {
    notes.push(`GPU "${gpu.name}" senza TDP nel DB: stima ${gpuWatts}W.`)
  }
  if (cpu && !hasDbCpuWatts) {
    notes.push(`CPU "${cpu.name}" senza TDP nel DB: stima ${cpuWatts}W.`)
  }
  if (isUnified && vramBandwidthGBs > 0) {
    notes.push(`Memoria unificata: banda allineata a ${ramBandwidthGBs} GB/s.`)
  }
  if (ram) {
    notes.push(
      `RAM da DB: ${ram.name} (${ram.unified ? 'unified' : 'discrete'}, ${ramBandwidthGBs} GB/s).`
    )
  } else if (!cpu) {
    notes.push(`CPU non nel DB: stima host ${cpuWatts}W (${channels}ch ${mtPerSec} MT/s).`)
  }

  const baseLabel =
    gpu && cpu
      ? `${gpu.name} + ${cpu.name}`
      : cpu?.name || gpu?.name || parsed.gpuQuery || parsed.raw.slice(0, 48) || 'Custom Rig'

  const label = secondaryGpu ? `2x ${baseLabel}` : baseLabel

  return {
    name: label,
    mode,
    vramGb,
    vramBandwidthGBs,
    ramGb,
    ramBandwidthGBs,
    estimatedWatts,
    sources: {
      vram: vramSource,
      vramBw: vramBwSource,
      ram: ramSource,
      ramBw: ramBwSource,
      watts: wattsSource
    },
    notes
  }
}