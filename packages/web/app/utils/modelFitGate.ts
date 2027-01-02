import type { HardwareProfile, ModelSpec } from '~/types/simulator'
import type { InferenceEstimate } from '~/composables/useInferenceMath'

export type ModelFitTier = 'native' | 'constrained' | 'incompatible'
export type AgentTaskKind = 'chat' | 'coding' | 'agent'
export type ModelTierFilter = 'all' | 'micro' | 'mini' | 'mid' | 'heavy'
export type TaskFitRating = 'green' | 'yellow' | 'red'
export type ReplacementGateSeverity = 'oom' | 'cpu-edge-overload' | 'low-throughput'

export interface CatalogModelLike extends ModelSpec {
  tier?: Exclude<ModelTierFilter, 'all'>
  minContextRecommended?: number
  taskProfiles?: Partial<Record<AgentTaskKind, TaskFitRating>>
}

export interface ModelReplacementGate {
  shouldSuggest: boolean
  severity: ReplacementGateSeverity | null
  reason: string
}

export interface ModelFitAssessment {
  modelId: string
  vendor: string
  tier: ModelFitTier
  taskFit: TaskFitRating
  reason: string
  memoryReason: string
  taskReason: string
  effectiveContextTokens: number
  requiredMemoryGb: number
  poolMemoryGb: number
  estimatedTps: number
  fitsInMemory: boolean
  regime: InferenceEstimate['regime']
  replacementGate: ModelReplacementGate
  score: number
}

export type ModelFitEstimateFn = (
  hardware: HardwareProfile,
  model: ModelSpec,
  contextTokens: number,
  promptTokens?: number,
  matchMultiplier?: number
) => InferenceEstimate

function getPoolMemoryGb(hw: HardwareProfile): number {
  const vram = Number.isFinite(hw.vramGb) ? Math.max(0, hw.vramGb) : 0
  const ram = Number.isFinite(hw.ramGb) ? Math.max(0, hw.ramGb) : 0
  if (hw.mode === 'unified') return Math.max(vram, ram)
  if (hw.mode === 'cpu-only') return ram > 0 ? ram : vram
  return vram + ram
}

function clampContextForModel(model: CatalogModelLike, requestedContext: number): number {
  const safeRequested = Number.isFinite(requestedContext) ? Math.max(512, requestedContext) : 16384
  const maxCtx =
    typeof model.maxContextTokens === 'number' &&
    Number.isFinite(model.maxContextTokens) &&
    model.maxContextTokens >= 512
      ? model.maxContextTokens
      : 128000
  return Math.min(safeRequested, maxCtx)
}

function getTaskReason(task: AgentTaskKind, rating: TaskFitRating): string {
  if (rating === 'green') return `Ottimo per task "${task}"`
  if (rating === 'yellow') return `Compromessi su task "${task}" (tool/multi-step)`
  return `Non adatto a task "${task}"`
}

function getActiveParamsB(model: CatalogModelLike): number {
  if (
    model.architecture === 'moe' &&
    typeof model.paramsActiveB === 'number' &&
    Number.isFinite(model.paramsActiveB) &&
    model.paramsActiveB > 0
  ) {
    return model.paramsActiveB
  }
  return Number.isFinite(model.paramsB) ? model.paramsB : 0
}

export function evaluateReplacementGate(params: {
  model: CatalogModelLike
  hardware: HardwareProfile
  task: AgentTaskKind
  estimate: InferenceEstimate
  poolMemoryGb: number
  isIncompatibleTier: boolean
  memoryReason: string
}): ModelReplacementGate {
  const { model, hardware, task, estimate, poolMemoryGb, isIncompatibleTier, memoryReason } = params

  if (isIncompatibleTier || !estimate.fitsInMemory || estimate.requiredMemoryGb > poolMemoryGb) {
    return {
      shouldSuggest: true,
      severity: 'oom',
      reason: memoryReason
    }
  }

  const activeParamsB = getActiveParamsB(model)
  const isCpuEdgeOverload =
    hardware.mode === 'cpu-only' &&
    poolMemoryGb <= 16 &&
    (model.tier === 'heavy' || activeParamsB >= 13 || estimate.tps < 1)

  if (isCpuEdgeOverload) {
    return {
      shouldSuggest: true,
      severity: 'cpu-edge-overload',
      reason: `Modello troppo pesante per profilo CPU-only (${estimate.tps} t/s stimati)`
    }
  }

  const isLowThroughputForTask =
    (task === 'agent' || task === 'coding') &&
    estimate.tps < 0.75 &&
    estimate.requiredMemoryGb >= poolMemoryGb * 0.75

  if (isLowThroughputForTask) {
    return {
      shouldSuggest: true,
      severity: 'low-throughput',
      reason: `Throughput critico per task "${task}" (${estimate.tps} t/s stimati)`
    }
  }

  return {
    shouldSuggest: false,
    severity: null,
    reason: ''
  }
}

export function assessModelForHardware(params: {
  model: CatalogModelLike
  hardware: HardwareProfile
  task: AgentTaskKind
  contextTokens: number
  promptTokens?: number
  estimateInference: ModelFitEstimateFn
}): ModelFitAssessment {
  const {
    model,
    hardware,
    task,
    contextTokens,
    promptTokens = 512,
    estimateInference
  } = params

  const vendor = model.vendor ?? 'Altro'
  const effectiveContextTokens = clampContextForModel(model, contextTokens)
  const poolMemoryGb = getPoolMemoryGb(hardware)
  const est = estimateInference(
    hardware,
    model,
    effectiveContextTokens,
    promptTokens,
    1
  )

  const taskFit: TaskFitRating = model.taskProfiles?.[task] ?? 'green'
  const taskReason = getTaskReason(task, taskFit)
  const taskBonus = taskFit === 'green' ? 40 : taskFit === 'yellow' ? -15 : -80

  // Nessun margine 1.15x sull'OOM: se non entra nel pool o fitsInMemory è false, è incompatibile.
  const hardOverflow =
    poolMemoryGb <= 0 ||
    !est.fitsInMemory ||
    est.requiredMemoryGb > poolMemoryGb

  if (hardOverflow) {
    const memoryReason =
      poolMemoryGb <= 0
        ? 'Pool memoria non disponibile sul rig'
        : `Memoria insufficiente (~${est.requiredMemoryGb} GB su ${poolMemoryGb} GB)`

    const replacementGate = evaluateReplacementGate({
      model,
      hardware,
      task,
      estimate: est,
      poolMemoryGb,
      isIncompatibleTier: true,
      memoryReason
    })

    return {
      modelId: model.id,
      vendor,
      tier: 'incompatible',
      taskFit,
      reason: memoryReason,
      memoryReason,
      taskReason,
      effectiveContextTokens,
      requiredMemoryGb: est.requiredMemoryGb,
      poolMemoryGb,
      estimatedTps: est.tps,
      fitsInMemory: est.fitsInMemory,
      regime: est.regime,
      replacementGate,
      score: -1000 + est.tps + taskBonus
    }
  }

  const isMemoryConstrained =
    est.regime === 'hybrid-offload' ||
    est.requiredMemoryGb > poolMemoryGb * 0.85

  if (isMemoryConstrained) {
    const memoryReason =
      est.regime === 'hybrid-offload'
        ? 'Offload ibrido VRAM/RAM'
        : 'Margine memoria stretto'

    const replacementGate = evaluateReplacementGate({
      model,
      hardware,
      task,
      estimate: est,
      poolMemoryGb,
      isIncompatibleTier: false,
      memoryReason
    })

    return {
      modelId: model.id,
      vendor,
      tier: 'constrained',
      taskFit,
      reason: memoryReason,
      memoryReason,
      taskReason,
      effectiveContextTokens,
      requiredMemoryGb: est.requiredMemoryGb,
      poolMemoryGb,
      estimatedTps: est.tps,
      fitsInMemory: est.fitsInMemory,
      regime: est.regime,
      replacementGate,
      score: 100 + est.tps + taskBonus
    }
  }

  const memoryReason = 'Entra nel pool con margine operativo'
  const replacementGate = evaluateReplacementGate({
    model,
    hardware,
    task,
    estimate: est,
    poolMemoryGb,
    isIncompatibleTier: false,
    memoryReason
  })

  return {
    modelId: model.id,
    vendor,
    tier: 'native',
    taskFit,
    reason: memoryReason,
    memoryReason,
    taskReason,
    effectiveContextTokens,
    requiredMemoryGb: est.requiredMemoryGb,
    poolMemoryGb,
    estimatedTps: est.tps,
    fitsInMemory: est.fitsInMemory,
    regime: est.regime,
    replacementGate,
    score: 500 + est.tps + taskBonus
  }
}

export function rankModelsForDevice(params: {
  models: CatalogModelLike[]
  hardware: HardwareProfile
  task: AgentTaskKind
  contextTokens: number
  promptTokens?: number
  estimateInference: ModelFitEstimateFn
  vendorFilter?: string
  tierFilter?: ModelTierFilter
  ignoreVendorFilter?: boolean
  excludeModelId?: string
}): ModelFitAssessment[] {
  const {
    models,
    vendorFilter,
    tierFilter = 'all',
    ignoreVendorFilter = false,
    excludeModelId,
    ...rest
  } = params

  return models
    .filter(m => (!excludeModelId ? true : m.id !== excludeModelId))
    .filter(m =>
      ignoreVendorFilter || !vendorFilter || vendorFilter === 'all'
        ? true
        : (m.vendor ?? 'Altro') === vendorFilter
    )
    .filter(m => (tierFilter === 'all' ? true : m.tier === tierFilter))
    .map(model => assessModelForHardware({ model, ...rest }))
    .sort((a, b) => b.score - a.score)
}