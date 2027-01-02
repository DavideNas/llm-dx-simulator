import {
  clampWorkflowAgents,
  type WorkflowPreset,
  type WorkflowStepDef,
  type WorkflowStepRole
} from '~/data/workflowPresets'
import type { CustomPresetRecord } from '~/utils/customPresets'
import type { PsuTier } from '~/utils/psuPower'

export interface SimModelPreset {
  id: string
  name: string
  paramsB: number
  paramsActiveB?: number
  weightGb?: number
  bandwidthEfficiency?: number
  quantization?: string
  maxContextTokens?: number
  architecture?: 'dense' | 'moe' | string
}

export interface InferenceEstimateLike {
  tps: number
  ttftSeconds: number
  effectiveBandwidthGBs: number
  requiredMemoryGb: number
  fitsInMemory: boolean
  regime: string
  estimatedWatts: number
  wallWatts: number
  psuLabel: string
  kwhPerHour: number
  usesAtxPsu?: boolean
}

export type EstimateInferenceFn = (
  hw: CustomPresetRecord,
  model: SimModelPreset,
  contextTokens: number,
  promptTokens: number,
  matchMultiplier: number,
  psuTier: PsuTier
) => InferenceEstimateLike

export interface SimulatedWorkflowStep {
  id: string
  label: string
  role: WorkflowStepRole
  iterations: number
  agentShare: number
  effectiveContextTokens: number
  totalPromptTokens: number
  totalOutputTokens: number
  modelId: string
  modelName: string
  modelSwapped: boolean
  regime: string
  fitsInMemory: boolean
  memoryPressure: boolean
  requiredMemoryGb: number
  poolMemoryGb: number
  tps: number
  prefillSec: number
  decodeSec: number
  swapSec: number
  externalSec: number
  totalSec: number
  wallWatts: number
  wh: number
  transitionLabel: string | null
  note?: string
}

export interface WorkflowSimulationResult {
  workflowId: string
  workflowName: string
  kind: WorkflowPreset['kind']
  agentCount: number
  effectiveAgentCount: number
  deferOutputUntilLastStep: boolean
  lastStepStartSec: number
  steps: SimulatedWorkflowStep[]
  totalModelSec: number
  totalSwapSec: number
  totalExternalSec: number
  totalWallSec: number
  totalWh: number
  peakMemoryGb: number
  poolMemoryGb: number
  anyOomRisk: boolean
  anyMemoryPressure: boolean
  degradedExecution: boolean
  swapCount: number
  bottleneckStepId: string | null
}

function finiteNonNegative(value: unknown, fallback = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.max(0, value)
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function getHardwarePoolGb(hw: CustomPresetRecord): number {
  const vram = finiteNonNegative(hw.vramGb, 0)
  const ram = finiteNonNegative(hw.ramGb, 0)
  if (hw.mode === 'unified') return Math.max(vram, ram)
  if (hw.mode === 'cpu-only') return ram > 0 ? ram : vram
  return vram + ram
}

function estimateModelWeightGb(model: SimModelPreset): number {
  if (
    typeof model.weightGb === 'number' &&
    Number.isFinite(model.weightGb) &&
    model.weightGb > 0
  ) {
    return model.weightGb
  }

  const params = Math.max(0.5, finiteNonNegative(model.paramsB, 8))
  const q = (model.quantization ?? '').toUpperCase()
  let bytesPerParam = 0.65
  if (q.includes('FP16') || q.includes('BF16')) bytesPerParam = 2.0
  else if (q.includes('Q8') || q.includes('INT8')) bytesPerParam = 1.05
  else if (q.includes('Q6')) bytesPerParam = 0.82
  else if (
    q.includes('MXFP4') ||
    q.includes('Q4') ||
    q.includes('INT4') ||
    q.includes('AWQ') ||
    q.includes('GPTQ')
  ) {
    bytesPerParam = 0.62
  } else if (q.includes('Q3')) {
    bytesPerParam = 0.48
  }
  return Number((params * bytesPerParam).toFixed(2))
}

function resolveStepContextTokens(
  step: WorkflowStepDef,
  baseContextTokens: number,
  carriedContextTokens: number,
  maxContextTokens: number
): number {
  const mult =
    typeof step.contextMultiplier === 'number' && Number.isFinite(step.contextMultiplier)
      ? Math.max(0, step.contextMultiplier)
      : 1
  const carryRatio =
    typeof step.carryContextRatio === 'number' && Number.isFinite(step.carryContextRatio)
      ? Math.min(1, Math.max(0, step.carryContextRatio))
      : 0

  const baseSlice = baseContextTokens * mult
  const carriedSlice = carriedContextTokens * carryRatio
  const combined = Math.max(baseSlice, carriedSlice + finiteNonNegative(step.promptTokens, 0))
  const clamped = Math.min(Math.max(0, combined), Math.max(1024, maxContextTokens))
  return Math.round(clamped)
}

function computeSwapSeconds(
  hw: CustomPresetRecord,
  model: SimModelPreset,
  poolGb: number
): number {
  const weightGb = estimateModelWeightGb(model)
  if (poolGb > 0 && weightGb <= poolGb * 0.8) {
    return 0.15
  }
  const transferBw =
    hw.mode === 'unified'
      ? Math.max(finiteNonNegative(hw.vramBandwidthGBs) || finiteNonNegative(hw.ramBandwidthGBs) || 100, 50)
      : Math.max(finiteNonNegative(hw.ramBandwidthGBs) || 40, 20)
  const rawSec = (weightGb / transferBw) * 1.35 + 0.6
  return Number(Math.min(Math.max(rawSec, 0.5), 45).toFixed(2))
}

function computeScalableStepShares(
  steps: WorkflowStepDef[],
  agentCount: number,
  defaultAgents: number
): number[] {
  const extraAgents = Math.max(0, agentCount - Math.max(1, defaultAgents))
  const shares = steps.map(step => {
    const base =
      typeof step.iterations === 'number' && Number.isFinite(step.iterations) && step.iterations > 0
        ? Math.round(step.iterations)
        : 1
    return base
  })

  if (extraAgents <= 0) return shares

  const scalableIndices = steps
    .map((step, idx) => ({ step, idx }))
    .filter(({ step }) => step.scalable !== false && step.role !== 'synthesis')

  if (!scalableIndices.length) return shares

  let remaining = extraAgents
  while (remaining > 0) {
    let allocatedInPass = 0
    for (const { step, idx } of scalableIndices) {
      if (remaining <= 0) break
      const cap =
        typeof step.maxParallel === 'number' && Number.isFinite(step.maxParallel) && step.maxParallel > 0
          ? Math.max(shares[idx], Math.round(step.maxParallel))
          : Number.POSITIVE_INFINITY
      if (shares[idx] < cap) {
        shares[idx] += 1
        remaining -= 1
        allocatedInPass += 1
      }
    }
    if (allocatedInPass === 0) break
  }

  return shares
}

export function simulateWorkflowForLane(params: {
  preset: WorkflowPreset
  hardware: CustomPresetRecord
  activeModel: SimModelPreset
  modelCatalog: SimModelPreset[]
  baseContextTokens: number
  psuTier: PsuTier
  estimateInference: EstimateInferenceFn
  agentCount?: number
}): WorkflowSimulationResult {
  const {
    preset,
    hardware,
    activeModel,
    modelCatalog,
    baseContextTokens,
    psuTier,
    estimateInference,
    agentCount: requestedAgentCount
  } = params

  const poolMemoryGb = getHardwarePoolGb(hardware)
  const effectiveAgentCount = clampWorkflowAgents(preset, requestedAgentCount ?? preset.defaultAgents)
  const stepShares = computeScalableStepShares(
    preset.steps,
    effectiveAgentCount,
    preset.defaultAgents
  )

  const simulatedSteps: SimulatedWorkflowStep[] = []

  let previousModelId: string | null = null
  let carriedContextTokens = 0
  let peakMemoryGb = 0
  let anyOomRisk = false
  let anyMemoryPressure = false
  let swapCount = 0

  let totalModelSec = 0
  let totalSwapSec = 0
  let totalExternalSec = 0
  let totalWh = 0
  let lastStepStartSec = 0

  for (let idx = 0; idx < preset.steps.length; idx++) {
    const step = preset.steps[idx]
    const isLastStep = idx === preset.steps.length - 1
    const baseIterations =
      typeof step.iterations === 'number' && Number.isFinite(step.iterations) && step.iterations > 0
        ? Math.round(step.iterations)
        : 1
    const iterations = stepShares[idx] ?? baseIterations
    const agentShare = iterations

    const stepModel =
      (step.modelOverrideId
        ? modelCatalog.find(m => m.id === step.modelOverrideId)
        : undefined) ?? activeModel

    const maxCtx =
      typeof stepModel.maxContextTokens === 'number' &&
      Number.isFinite(stepModel.maxContextTokens) &&
      stepModel.maxContextTokens >= 1024
        ? stepModel.maxContextTokens
        : 128000

    const promptTokens = finiteNonNegative(step.promptTokens, 0)
    const outputTokens = finiteNonNegative(step.outputTokens, 0)
    const hasModelWork = promptTokens > 0 || outputTokens > 0

    const extraAgentPressure = Math.max(0, effectiveAgentCount - preset.defaultAgents)
    const kvContentionMult =
      step.scalable !== false && extraAgentPressure > 0
        ? 1 + Math.min(0.45, extraAgentPressure * 0.05)
        : 1

    const effectiveContextTokens = hasModelWork
      ? Math.min(
          maxCtx,
          Math.round(
            resolveStepContextTokens(step, baseContextTokens, carriedContextTokens, maxCtx) *
              kvContentionMult
          )
        )
      : 0

    let est: InferenceEstimateLike | null = null
    if (hasModelWork) {
      est = estimateInference(
        hardware,
        stepModel,
        Math.max(1024, effectiveContextTokens),
        Math.max(1, promptTokens),
        1,
        psuTier
      )
    }

    const modelSwapped = Boolean(
      hasModelWork && previousModelId && previousModelId !== stepModel.id
    )
    const swapSecPerIter = modelSwapped
      ? computeSwapSeconds(hardware, stepModel, poolMemoryGb)
      : 0
    const swapSec = Number((swapSecPerIter * iterations).toFixed(2))
    if (modelSwapped) swapCount += iterations

    const rawTps = est ? Math.max(finiteNonNegative(est.tps, 0.1), 0.1) : 0
    const bandwidthContentionFactor =
      step.scalable !== false && iterations > baseIterations
        ? 1 / (1 + Math.min(0.35, (iterations - baseIterations) * 0.045))
        : 1
    const tps = rawTps > 0 ? rawTps * bandwidthContentionFactor : 0

    const stepRegime = hasModelWork ? (est?.regime ?? 'full-vram') : 'io-wait'
    const basePrefillSecPerIter = est ? finiteNonNegative(est.ttftSeconds, 0) : 0
    const contextRatioForPrefill =
      hasModelWork && promptTokens > 0
        ? clamp(effectiveContextTokens / Math.max(promptTokens, 64), 1, 6)
        : 1
    const stepContextPrefillFactor =
      stepRegime === 'cpu-only'
        ? clamp(Math.pow(contextRatioForPrefill, 0.45), 1, 2.5)
        : clamp(Math.pow(contextRatioForPrefill, 0.2), 1, 1.45)
    const prefillSecPerIter = basePrefillSecPerIter * stepContextPrefillFactor

    const decodeSecPerIter =
      est && outputTokens > 0 && tps > 0 ? outputTokens / tps : 0

    const carryRatio =
      typeof step.carryContextRatio === 'number' && Number.isFinite(step.carryContextRatio)
        ? Math.min(1, Math.max(0, step.carryContextRatio))
        : 0

    const repeatPrefillScale = iterations > 1 ? 1 - carryRatio * 0.35 : 1
    const effectivePrefillIterations = 1 + (iterations - 1) * repeatPrefillScale

    const prefillSec = Number((prefillSecPerIter * effectivePrefillIterations).toFixed(2))
    const decodeSec = Number((decodeSecPerIter * iterations).toFixed(2))

    const externalIoPerIter = finiteNonNegative(step.externalIoSeconds, 0)
    const externalSec = Number((externalIoPerIter * iterations).toFixed(2))

    const baseMemoryGb = est ? finiteNonNegative(est.requiredMemoryGb, 0) : 0
    const kvOverheadGb =
      hasModelWork && extraAgentPressure > 0 && step.scalable !== false
        ? Number((baseMemoryGb * Math.min(0.28, extraAgentPressure * 0.03)).toFixed(2))
        : 0
    const requiredMemoryGb = Number((baseMemoryGb + kvOverheadGb).toFixed(2))
    const fitsInMemory =
      poolMemoryGb > 0 ? requiredMemoryGb <= poolMemoryGb : est ? Boolean(est.fitsInMemory) : true

    const poolUsageRatio = poolMemoryGb > 0 ? requiredMemoryGb / poolMemoryGb : 0
    const memoryPressure =
      hasModelWork && (!fitsInMemory || (stepRegime === 'cpu-only' && poolUsageRatio > 0.85))

    const thrashFactor = !fitsInMemory
      ? 1.35
      : stepRegime === 'cpu-only' && poolUsageRatio > 0.85
        ? clamp(1 + (poolUsageRatio - 0.85) * 2.5, 1, 1.45)
        : 1

    const scaledPrefillSec = Number((prefillSec * thrashFactor).toFixed(2))
    const scaledDecodeSec = Number((decodeSec * thrashFactor).toFixed(2))

    const totalSec = Number((scaledPrefillSec + scaledDecodeSec + swapSec + externalSec).toFixed(2))
    const activeSecForPower = scaledPrefillSec + scaledDecodeSec + swapSec

    const idleOrWallWatts = est
      ? finiteNonNegative(est.wallWatts, 100)
      : Math.max(15, Math.round(finiteNonNegative(hardware.estimatedWatts, 100) * 0.25))
    const wh = Number((idleOrWallWatts * (activeSecForPower / 3600)).toFixed(3))

    if (requiredMemoryGb > peakMemoryGb) peakMemoryGb = requiredMemoryGb
    if (hasModelWork && !fitsInMemory) anyOomRisk = true
    if (memoryPressure) anyMemoryPressure = true

    const totalPromptTokens = promptTokens * iterations
    const totalOutputTokens = outputTokens * iterations

    if (hasModelWork) {
      carriedContextTokens = Math.min(
        maxCtx,
        Math.round(effectiveContextTokens * carryRatio + outputTokens)
      )
      previousModelId = stepModel.id
    }

    if (isLastStep) {
      lastStepStartSec = Number((totalModelSec + totalSwapSec + totalExternalSec).toFixed(2))
    }

    let transitionLabel: string | null = null
    if (modelSwapped) transitionLabel = `swap ${swapSec.toFixed(1)}s`
    else if (externalSec > 0 && !hasModelWork) transitionLabel = `I/O ${externalSec.toFixed(1)}s`
    else if (carryRatio >= 0.5) transitionLabel = `KV ${Math.round(carryRatio * 100)}%`

    simulatedSteps.push({
      id: step.id,
      label: step.label,
      role: step.role,
      iterations,
      agentShare,
      effectiveContextTokens,
      totalPromptTokens,
      totalOutputTokens,
      modelId: stepModel.id,
      modelName: stepModel.name,
      modelSwapped,
      regime: stepRegime,
      fitsInMemory,
      memoryPressure,
      requiredMemoryGb,
      poolMemoryGb,
      tps: tps > 0 ? Number((tps / thrashFactor).toFixed(1)) : 0,
      prefillSec: scaledPrefillSec,
      decodeSec: scaledDecodeSec,
      swapSec,
      externalSec,
      totalSec,
      wallWatts: idleOrWallWatts,
      wh,
      transitionLabel,
      note: step.note
    })

    totalModelSec += scaledPrefillSec + scaledDecodeSec
    totalSwapSec += swapSec
    totalExternalSec += externalSec
    totalWh += wh
  }

  let bottleneckStepId: string | null = null
  let maxStepSec = -1
  for (const s of simulatedSteps) {
    if (s.totalSec > maxStepSec) {
      maxStepSec = s.totalSec
      bottleneckStepId = s.id
    }
  }

  const roundedModelSec = Number(totalModelSec.toFixed(2))
  const roundedSwapSec = Number(totalSwapSec.toFixed(2))
  const roundedExternalSec = Number(totalExternalSec.toFixed(2))

  return {
    workflowId: preset.id,
    workflowName: preset.name,
    kind: preset.kind,
    agentCount: effectiveAgentCount,
    effectiveAgentCount,
    deferOutputUntilLastStep: Boolean(preset.deferOutputUntilLastStep),
    lastStepStartSec,
    steps: simulatedSteps,
    totalModelSec: roundedModelSec,
    totalSwapSec: roundedSwapSec,
    totalExternalSec: roundedExternalSec,
    totalWallSec: Number((roundedModelSec + roundedSwapSec + roundedExternalSec).toFixed(2)),
    totalWh: Number(totalWh.toFixed(3)),
    peakMemoryGb: Number(peakMemoryGb.toFixed(1)),
    poolMemoryGb: Number(poolMemoryGb.toFixed(1)),
    anyOomRisk,
    anyMemoryPressure,
    degradedExecution: anyOomRisk || anyMemoryPressure,
    swapCount,
    bottleneckStepId
  }
}