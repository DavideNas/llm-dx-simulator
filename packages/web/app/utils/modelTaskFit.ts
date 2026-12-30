import type { HardwareProfile } from '~/types/simulator'

export type TaskType = 'chat' | 'coding' | 'agent'
export type FitBadge = 'green' | 'yellow' | 'red'
export type ModelTier = 'micro' | 'mini' | 'mid' | 'heavy'

export interface ModelTaskFitInput {
  id?: string
  name: string
  architecture?: 'dense' | 'moe' | string
  paramsB?: number
  paramsActiveB?: number
  weightGb: number
  overheadFactor?: number
  maxContextTokens?: number
  tier?: ModelTier
  minContextRecommended?: number
  taskProfiles?: Partial<Record<TaskType, FitBadge>>
}

export interface ModelFitContext {
  hardware: Pick<HardwareProfile, 'mode' | 'vramGb' | 'ramGb' | 'vramBandwidthGBs' | 'ramBandwidthGBs'>
  task: TaskType
  targetContextTokens?: number
}

export interface ModelTaskFitResult {
  badge: FitBadge
  taskBadge: FitBadge
  memoryBadge: FitBadge
  orderScore: number
  estimatedFootprintGb: number
  availableMemoryGb: number
  memoryRatio: number | null
  reason: string
  reasons: string[]
}

const BADGE_RANK: Record<FitBadge, number> = {
  green: 2,
  yellow: 1,
  red: 0
}

const RANK_TO_BADGE: Record<number, FitBadge> = {
  2: 'green',
  1: 'yellow',
  0: 'red'
}

function inferTier(model: ModelTaskFitInput): ModelTier {
  if (model.tier) return model.tier
  const params = model.paramsB ?? 0
  if (params >= 65 || model.weightGb >= 36) return 'heavy'
  if (params >= 14 || model.weightGb >= 10) return 'mid'
  if (params >= 7 || model.weightGb >= 4.5) return 'mini'
  return 'micro'
}

function inferTaskBadge(model: ModelTaskFitInput, task: TaskType): FitBadge {
  const explicit = model.taskProfiles?.[task]
  if (explicit) return explicit

  const tier = inferTier(model)
  const isMoE = model.architecture === 'moe'
  const activeParams = model.paramsActiveB ?? model.paramsB ?? 0

  if (task === 'chat') {
    return tier === 'heavy' && model.weightGb >= 60 ? 'yellow' : 'green'
  }

  if (task === 'coding') {
    if (tier === 'micro') return isMoE && activeParams >= 3 ? 'yellow' : 'red'
    if (tier === 'mini') return 'yellow'
    return 'green'
  }

  // task === 'agent'
  if (tier === 'micro') return 'red'
  if (tier === 'mini') return 'yellow'
  if (tier === 'mid') return isMoE ? 'green' : 'yellow'
  return 'green'
}

function getAvailableMemoryGb(hardware: ModelFitContext['hardware']): number {
  const vram = Math.max(0, hardware.vramGb ?? 0)
  const ram = Math.max(0, hardware.ramGb ?? 0)

  if (hardware.mode === 'unified') {
    return Math.max(vram, ram)
  }
  if (hardware.mode === 'cpu-only') {
    return ram
  }
  if (hardware.mode === 'hybrid-offload') {
    // Margine conservativo: VRAM piena + quota utile di RAM di sistema per offload
    return vram + ram * 0.5
  }
  return vram
}

function estimateFootprintGb(model: ModelTaskFitInput, targetContextTokens: number): number {
  const overhead = model.overheadFactor ?? 1.15
  const baseWeights = Math.max(0, model.weightGb ?? 0) * overhead

  // Stima leggera della KV cache in funzione del contesto target
  const ctxFactor = Math.max(0, targetContextTokens) / 32768
  const params = Math.max(1, model.paramsB ?? 8)
  const kvCacheGb = Math.min(24, (params / 32) * 3.5 * ctxFactor)

  return Number((baseWeights + kvCacheGb).toFixed(1))
}

export function evaluateModelTaskFit(
  model: ModelTaskFitInput,
  ctx: ModelFitContext
): ModelTaskFitResult {
  const targetCtx = ctx.targetContextTokens ?? model.minContextRecommended ?? 32768
  const taskBadge = inferTaskBadge(model, ctx.task)
  const footprintGb = estimateFootprintGb(model, targetCtx)
  const availableGb = getAvailableMemoryGb(ctx.hardware)

  const reasons: string[] = []
  let memoryBadge: FitBadge = 'green'
  let memoryRatio: number | null = null

  if (availableGb > 0) {
    memoryRatio = footprintGb / availableGb

    if (memoryRatio > 1.05) {
      memoryBadge = 'red'
      reasons.push(`Memoria insufficiente (~${footprintGb} GB stimati vs ${availableGb.toFixed(0)} GB)`)
    } else if (memoryRatio > 0.85 || (ctx.hardware.mode === 'hybrid-offload' && footprintGb > (ctx.hardware.vramGb ?? 0))) {
      memoryBadge = 'yellow'
      reasons.push(`Margine memoria stretto o offload (~${footprintGb} GB / ${availableGb.toFixed(0)} GB)`)
    }
  } else {
    memoryBadge = 'yellow'
    reasons.push('Memoria hardware non rilevata')
  }

  if (model.maxContextTokens && targetCtx > model.maxContextTokens) {
    memoryBadge = 'red'
    reasons.push(`Contesto target (${targetCtx}) oltre il limite del modello (${model.maxContextTokens})`)
  }

  if (taskBadge === 'red') {
    reasons.push(`Poco adatto per task "${ctx.task}"`)
  } else if (taskBadge === 'yellow') {
    reasons.push(`Compromessi su task "${ctx.task}" (tool/multi-step)`)
  }

  const finalRank = Math.min(BADGE_RANK[taskBadge], BADGE_RANK[memoryBadge])
  const badge = RANK_TO_BADGE[finalRank]

  if (!reasons.length) {
    reasons.push(`Allineato a "${ctx.task}" con margine memoria sano`)
  }

  // Ordina: green -> yellow -> red, poi per minor footprint a parità di badge
  const orderScore = finalRank * 1000 - footprintGb

  return {
    badge,
    taskBadge,
    memoryBadge,
    orderScore,
    estimatedFootprintGb: footprintGb,
    availableMemoryGb: availableGb,
    memoryRatio,
    reason: reasons[0],
    reasons
  }
}

export function sortModelsByTaskFit<T extends ModelTaskFitInput>(
  models: T[],
  ctx: ModelFitContext
): Array<{ model: T; fit: ModelTaskFitResult }> {
  return models
    .map(model => ({ model, fit: evaluateModelTaskFit(model, ctx) }))
    .sort((a, b) => b.fit.orderScore - a.fit.orderScore)
}