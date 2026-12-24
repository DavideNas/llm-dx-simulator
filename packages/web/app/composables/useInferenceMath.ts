import type { HardwareProfile, ModelSpec } from '~/types/simulator'
import { MIN_RAM_CAPACITY_GB } from '~/utils/hardwareDb'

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
}

const KV_GB_PER_1K_TOKENS_PER_10B = 0.045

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

export function useInferenceMath() {
  function estimateInference(
    hardware: HardwareProfile,
    model: ModelSpec,
    contextTokens: number,
    promptTokens = 512,
    matchMultiplier = 1
  ): InferenceEstimate {
    const safeCtx = Math.max(512, finiteOr(contextTokens, 4096, 512))
    const safePrompt = Math.max(64, Math.min(finiteOr(promptTokens, 512, 64), safeCtx))
    const safeMatch = Math.max(0.5, finiteOr(matchMultiplier, 1, 0.5))

    const paramsB = Math.max(0.5, finiteOr(model.paramsB, 32, 0.5))
    const weightGb = Math.max(0.5, finiteOr(model.weightGb, 16, 0.5))
    const modelBwEfficiency = Math.max(
      0.1,
      Math.min(1.2, finiteOr(model.bandwidthEfficiency, 0.8, 0.1))
    )

    const vramGb = finiteOr(hardware.vramGb, 0, 0)
    const ramGb = Math.max(
      MIN_RAM_CAPACITY_GB,
      finiteOr(hardware.ramGb, 32, MIN_RAM_CAPACITY_GB)
    )
    const vramBandwidthGBs = finiteOr(hardware.vramBandwidthGBs, 0, 0)
    const ramBandwidthGBs = Math.max(1, finiteOr(hardware.ramBandwidthGBs, 64, 1))
    const baseWatts = finiteOr(hardware.estimatedWatts, 250, 1)

    const isDualGpuDiscrete = Boolean(
      hardware.dualGpu?.enabled &&
        hardware.mode !== 'unified' &&
        hardware.mode !== 'cpu-only' &&
        vramGb > 0
    )

    const kvCacheGb = Number(
      ((safeCtx / 1000) * (paramsB / 10) * KV_GB_PER_1K_TOKENS_PER_10B).toFixed(2)
    )
    const requiredMemoryGb = Number((weightGb + kvCacheGb).toFixed(2))

    const totalSystemPoolGb =
      hardware.mode === 'unified'
        ? Math.max(ramGb, vramGb)
        : vramGb + ramGb

    const fitsInMemory = requiredMemoryGb <= totalSystemPoolGb
    const vramCapacity = hardware.mode === 'unified' ? totalSystemPoolGb : vramGb
    const vramRatio =
      vramCapacity > 0 ? Math.min(1, vramCapacity / Math.max(requiredMemoryGb, 0.1)) : 0

    let regime: InferenceRegime
    let baseBandwidthGBs: number
    let regimeEfficiency: number
    let offloadPenalty: number

    if (hardware.mode === 'unified') {
      regime = 'unified'
      baseBandwidthGBs = ramBandwidthGBs > 0 ? ramBandwidthGBs : vramBandwidthGBs
      regimeEfficiency = 0.72
      offloadPenalty = fitsInMemory ? 1 : 0.35
    } else if (hardware.mode === 'cpu-only' || vramGb <= 0) {
      regime = 'cpu-only'
      baseBandwidthGBs = ramBandwidthGBs
      regimeEfficiency = 0.58
      offloadPenalty = fitsInMemory ? 1 : 0.3
    } else if (vramCapacity >= requiredMemoryGb) {
      regime = 'full-vram'
      const dualBoost = isDualGpuDiscrete ? 1.15 : 1
      baseBandwidthGBs = vramBandwidthGBs * dualBoost
      regimeEfficiency = 0.92
      offloadPenalty = 1
    } else {
      regime = 'hybrid-offload'
      const gpuShare = vramRatio
      const cpuShare = 1 - gpuShare
      const dualGpuShareBoost = isDualGpuDiscrete ? 1.08 : 1
      baseBandwidthGBs =
        gpuShare * vramBandwidthGBs * dualGpuShareBoost + cpuShare * ramBandwidthGBs
      regimeEfficiency = 0.62
      offloadPenalty = fitsInMemory ? 0.72 - cpuShare * 0.22 : 0.25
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

    const contextPressure = Math.min(1, safeCtx / 128000)
    const kvReadFactor = 0.15 + contextPressure * 0.65
    const bytesPerTokenGb = Math.max(0.5, weightGb + kvCacheGb * kvReadFactor)
    const rawTps = effectiveBandwidthGBs / bytesPerTokenGb
    const tps = Number(Math.max(0.2, Math.min(240, rawTps)).toFixed(1))

    const prefillFactor =
      regime === 'full-vram'
        ? 0.00055
        : regime === 'unified'
          ? 0.0011
          : regime === 'hybrid-offload'
            ? 0.0028
            : 0.006

    const dualPrefillFactor = isDualGpuDiscrete ? 0.9 : 1
    const attentionOverhead = 1 + Math.pow(contextPressure, 1.4) * 1.35
    const memoryThrashMultiplier = fitsInMemory
      ? 1
      : regime === 'hybrid-offload'
        ? 3.2
        : 2.6
    const modelScale = Math.pow(Math.max(1, paramsB) / 32, 0.85)

    const ttftSeconds = Number(
      Math.max(
        0.08,
        ((safePrompt * prefillFactor * dualPrefillFactor * modelScale * attentionOverhead) /
          safeMatch) *
          memoryThrashMultiplier
      ).toFixed(2)
    )

    const loadScale =
      regime === 'full-vram'
        ? 0.95
        : regime === 'hybrid-offload'
          ? 0.88
          : regime === 'unified'
            ? 0.72
            : 0.65
    const contextLoadBoost = 1 + contextPressure * 0.1
    const estimatedWatts = Math.max(1, Math.round(baseWatts * loadScale * contextLoadBoost))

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
      estimatedWatts
    }
  }

  return { estimateInference }
}