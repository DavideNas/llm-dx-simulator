import type { HardwareProfile, ModelSpec } from '~/types/simulator'
import { MIN_RAM_CAPACITY_GB } from '~/utils/hardwareDb'
import {
  calcWallPower,
  normalizePsuTier,
  type PowerDeliveryKind,
  type PsuTier
} from '~/utils/psuPower'

export type InferenceRegime = 'full-vram' | 'hybrid-offload' | 'unified' | 'cpu-only'

export type BottleneckReason =
  | 'compute'
  | 'memory-bandwidth'
  | 'offload-swap'
  | 'oom'

export interface InferenceEstimate {
  regime: InferenceRegime
  bottleneckReason: BottleneckReason
  fitsInMemory: boolean
  vramRatio: number
  kvCacheGb: number
  requiredMemoryGb: number
  prefillTokens: number
  effectiveBandwidthGBs: number
  tps: number
  ttftSeconds: number
  estimatedWatts: number
  psuTier: PsuTier
  deliveryKind: PowerDeliveryKind
  usesAtxPsu: boolean
  psuLabel: string
  psuEfficiency: number
  wallWatts: number
  kw: number
  kwhPerHour: number
}

const KV_GB_PER_1K_TOKENS_PER_10B = 0.045
const MAX_TOTAL_RIG_WATTS = 1600

function finiteOr(value: unknown, fallback: number, min = -Infinity): number {
  const num =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : NaN
  if (!Number.isFinite(num)) return Math.max(min, fallback)
  return Math.max(min, num)
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function useInferenceMath() {
  function estimateInference(
    hardware: HardwareProfile,
    model: ModelSpec,
    contextTokens: number,
    promptTokens = 512,
    matchMultiplier = 1,
    psuTier: PsuTier = 'gold'
  ): InferenceEstimate {
    const safeCtx = Math.max(512, finiteOr(contextTokens, 4096, 512))
    const safePrompt = Math.max(64, Math.min(finiteOr(promptTokens, 512, 64), safeCtx))
    const safeMatch = clamp(finiteOr(matchMultiplier, 1, 0.5), 0.5, 2)
    const safePsuTier = normalizePsuTier(psuTier, 'gold')

    const paramsB = Math.max(0.5, finiteOr(model.paramsB, 32, 0.5))
    const activeParamsB = Math.max(
      0.5,
      Math.min(paramsB, finiteOr(model.paramsActiveB, paramsB, 0.5))
    )
    const isMoe = model.architecture === 'moe' && activeParamsB < paramsB
    const moeActiveRatio = isMoe ? clamp(activeParamsB / paramsB, 0.12, 1) : 1

    const weightGb = Math.max(0.5, finiteOr(model.weightGb, 16, 0.5))
    const modelBwEfficiency = clamp(finiteOr(model.bandwidthEfficiency, 0.8, 0.1), 0.1, 1.2)

    const isCustomRig = Boolean((hardware as HardwareProfile & { isCustom?: boolean }).isCustom)
    const isEdgeOrCpuOnly =
      hardware.mode === 'cpu-only' ||
      (hardware.category === 'mini' && /rpi|raspberry/i.test(`${hardware.id ?? ''} ${hardware.name ?? ''}`))
    const minRamGb = isCustomRig && !isEdgeOrCpuOnly ? MIN_RAM_CAPACITY_GB : 1

    const vramGb = finiteOr(hardware.vramGb, 0, 0)
    const ramGb = Math.max(
      minRamGb,
      finiteOr(hardware.ramGb, isCustomRig && !isEdgeOrCpuOnly ? 32 : 4, minRamGb)
    )
    const vramBandwidthGBs = finiteOr(hardware.vramBandwidthGBs, 0, 0)
    const ramBandwidthGBs = Math.max(1, finiteOr(hardware.ramBandwidthGBs, 64, 1))
    const baseWatts = clamp(finiteOr(hardware.estimatedWatts, 250, 1), 1, MAX_TOTAL_RIG_WATTS)

    const isDualGpuDiscrete = Boolean(
      hardware.dualGpu?.enabled &&
        hardware.mode !== 'unified' &&
        hardware.mode !== 'cpu-only' &&
        vramGb > 0
    )

    // L'occupazione di memoria resta ancorata ai parametri totali del modello.
    const kvCacheGb = Number(
      ((safeCtx / 1000) * (paramsB / 10) * KV_GB_PER_1K_TOKENS_PER_10B).toFixed(2)
    )
    const requiredMemoryGb = Number((weightGb + kvCacheGb).toFixed(2))

    // Nota: hardware.vramGb è trattato come già aggregato per i preset Dual GPU.
    const totalSystemPoolGb =
      hardware.mode === 'unified'
        ? Math.max(ramGb, vramGb)
        : vramGb + ramGb

    const fitsInMemory = requiredMemoryGb <= totalSystemPoolGb
    const poolUsageRatio = requiredMemoryGb / Math.max(totalSystemPoolGb, 0.1)
    const poolRatio = clamp(totalSystemPoolGb / Math.max(requiredMemoryGb, 0.1), 0.25, 1)

    const memoryPressureFactor =
      poolUsageRatio > 0.8
        ? clamp(1 - (poolUsageRatio - 0.8) * 1.4, 0.55, 1)
        : 1

    const vramCapacity = hardware.mode === 'unified' ? totalSystemPoolGb : vramGb
    const vramRatio =
      vramCapacity > 0 ? clamp(vramCapacity / Math.max(requiredMemoryGb, 0.1), 0, 1) : 0

    let regime: InferenceRegime
    let baseBandwidthGBs: number
    let regimeEfficiency: number
    let offloadPenalty: number
    let offloadFraction = 0

    if (hardware.mode === 'unified') {
      regime = 'unified'
      baseBandwidthGBs = Math.max(vramBandwidthGBs, ramBandwidthGBs)
      regimeEfficiency = fitsInMemory ? 0.85 : 0.62
      offloadPenalty = fitsInMemory ? 1 : clamp(0.35 + poolRatio * 0.4, 0.35, 0.85)
    } else if (hardware.mode === 'cpu-only' || vramGb <= 0) {
      regime = 'cpu-only'
      baseBandwidthGBs = ramBandwidthGBs
      regimeEfficiency = 0.48
      offloadPenalty = fitsInMemory
        ? memoryPressureFactor
        : clamp(0.3 + poolRatio * 0.4, 0.3, 0.8) * memoryPressureFactor
    } else if (vramCapacity >= requiredMemoryGb) {
      regime = 'full-vram'
      const dualBoost = isDualGpuDiscrete ? 1.15 : 1
      baseBandwidthGBs = vramBandwidthGBs * dualBoost
      regimeEfficiency = 0.92
      offloadPenalty = 1
    } else {
      regime = 'hybrid-offload'
      const offloadGb = Math.max(0, requiredMemoryGb - vramCapacity)
      offloadFraction = clamp(offloadGb / Math.max(requiredMemoryGb, 0.1), 0, 1)
      const gpuFraction = 1 - offloadFraction

      const dualGpuShareBoost = isDualGpuDiscrete ? 1.08 : 1
      const safeGpuBw = Math.max(1, vramBandwidthGBs * dualGpuShareBoost)
      const safeRamBw = Math.max(1, ramBandwidthGBs)

      // componentTime già incorpora il peso di PCIe/RAM; evitiamo una seconda penalità drastica.
      const pcieContention = 1.2 + offloadFraction * 0.45
      const componentTime =
        gpuFraction / safeGpuBw + (offloadFraction * pcieContention) / safeRamBw

      baseBandwidthGBs = componentTime > 0 ? 1 / componentTime : safeRamBw
      regimeEfficiency = clamp(0.78 - offloadFraction * 0.15, 0.55, 0.78)

      if (fitsInMemory) {
        offloadPenalty = clamp(0.95 - offloadFraction * 0.12, 0.82, 0.95)
      } else {
        offloadPenalty = clamp(0.55 + poolRatio * 0.3, 0.55, 0.85)
      }
    }

    const rawEffectiveBandwidthGBs =
      baseBandwidthGBs *
      modelBwEfficiency *
      regimeEfficiency *
      offloadPenalty *
      safeMatch

    const bandwidthCap =
      baseBandwidthGBs > 0 ? baseBandwidthGBs * 0.95 : rawEffectiveBandwidthGBs
    const effectiveBandwidthGBs = Number(
      Math.min(bandwidthCap, rawEffectiveBandwidthGBs).toFixed(1)
    )

    const contextPressure = clamp(safeCtx / 128000, 0, 1)
    const kvReadFactor = 0.15 + contextPressure * 0.65

    // In decode, i modelli MoE leggono una frazione ridotta dei pesi (shared + expert attivi).
    const activeWeightGb = isMoe
      ? weightGb * clamp(0.25 + moeActiveRatio * 0.75, 0.2, 1)
      : weightGb

    const bytesPerTokenGb = Math.max(0.5, activeWeightGb + kvCacheGb * kvReadFactor)
    const rawTps = effectiveBandwidthGBs / bytesPerTokenGb
    const tps = Number(clamp(rawTps, 0.2, 240).toFixed(1))

    const prefillFactor =
      regime === 'full-vram'
        ? 0.00055
        : regime === 'unified'
          ? 0.0011
          : regime === 'hybrid-offload'
            ? 0.0028
            : 0.018

    const dualPrefillFactor = isDualGpuDiscrete ? 0.9 : 1
    const attentionOverhead = 1 + Math.pow(contextPressure, 1.4) * 1.35
    const contextRatio = Math.max(1, safeCtx / Math.max(safePrompt, 64))
    const contextPrefillScale =
      regime === 'cpu-only'
        ? clamp(1 + Math.log2(contextRatio) * 0.65, 1, 5.5)
        : clamp(1 + Math.log2(contextRatio) * 0.15, 1, 1.8)
    const hybridPrefillPenalty =
      regime === 'hybrid-offload' ? 1 + offloadFraction * 0.45 : 1

    const overflowSeverity = fitsInMemory ? 0 : clamp(1 - poolRatio, 0, 0.75)
    const pressureTtftScale =
      regime === 'cpu-only' && poolUsageRatio > 0.8
        ? clamp(1 + (poolUsageRatio - 0.8) * 6, 1, 2.5)
        : 1
    const memoryThrashMultiplier = (
      fitsInMemory
        ? 1
        : regime === 'hybrid-offload'
          ? 1.4 + overflowSeverity * 2.2
          : 1.3 + overflowSeverity * 1.7
    ) * pressureTtftScale

    const modelScale = Math.pow(Math.max(1, activeParamsB) / 32, 0.85)

    // Proxy leggero di compute/prefill legato alla banda di riferimento del regime
    // (evita TTFT identico tra chip con GPU core/banda molto diversi, con clamp stretto).
    const referenceBw =
      regime === 'unified'
        ? Math.max(vramBandwidthGBs, ramBandwidthGBs, 1)
        : regime === 'cpu-only'
          ? Math.max(ramBandwidthGBs, 1)
          : Math.max(vramBandwidthGBs, ramBandwidthGBs, 1)

    const computeScalingFactor =
      regime === 'cpu-only'
        ? 1
        : clamp(Math.pow(307.2 / referenceBw, 0.35), 0.65, 1.35)

    const ttftSeconds = Number(
      Math.max(
        0.08,
        ((safePrompt *
          prefillFactor *
          dualPrefillFactor *
          computeScalingFactor *
          modelScale *
          attentionOverhead *
          contextPrefillScale *
          hybridPrefillPenalty) /
          safeMatch) *
          memoryThrashMultiplier
      ).toFixed(2)
    )

    const loadScale =
      regime === 'full-vram'
        ? 0.95
        : regime === 'hybrid-offload'
          ? fitsInMemory
            ? 0.84
            : 0.76
          : regime === 'unified'
            ? 0.72
            : 0.65

    const contextLoadBoost = 1 + contextPressure * 0.08
    const estimatedWatts = clamp(
      Math.round(baseWatts * loadScale * contextLoadBoost),
      1,
      MAX_TOTAL_RIG_WATTS
    )

    const wallPower = calcWallPower(estimatedWatts, safePsuTier, {
      category: hardware.category,
      mode: hardware.mode,
      isCustom: isCustomRig,
      dualGpuEnabled: isDualGpuDiscrete
    })

    const bottleneckReason: BottleneckReason = !fitsInMemory
      ? 'oom'
      : regime === 'hybrid-offload'
        ? 'offload-swap'
        : safePrompt >= 16384
          ? 'compute'
          : 'memory-bandwidth'

    return {
      regime,
      bottleneckReason,
      fitsInMemory,
      vramRatio: Number(vramRatio.toFixed(2)),
      kvCacheGb,
      requiredMemoryGb,
      prefillTokens: safePrompt,
      effectiveBandwidthGBs,
      tps,
      ttftSeconds,
      estimatedWatts,
      psuTier: wallPower.tier,
      deliveryKind: wallPower.deliveryKind,
      usesAtxPsu: wallPower.usesAtxPsu,
      psuLabel: wallPower.label,
      psuEfficiency: wallPower.efficiency,
      wallWatts: wallPower.wallWatts,
      kw: wallPower.kw,
      kwhPerHour: wallPower.kwhPerHour
    }
  }

  return { estimateInference }
}