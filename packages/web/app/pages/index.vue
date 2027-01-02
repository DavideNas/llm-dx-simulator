<script setup lang="ts">
import { modelGroups, modelPresets } from '~/data/modelPresets'
import {
  AGENT_COUNT_MAX,
  DEFAULT_WORKFLOW_ID,
  WORKFLOW_PRESETS,
  clampWorkflowAgents,
  getWorkflowPresetById,
  type WorkflowPreset
} from '~/data/workflowPresets'
import { useInferenceMath } from '~/composables/useInferenceMath'
import { useTokenStreamer } from '~/composables/useTokenStreamer'
import { useDualLaneModelSelection } from '~/composables/useModelSelection'
import RigSetupModal from '~/components/RigSetupModal.vue'
import WorkflowLaneView from '~/components/WorkflowLaneView.vue'
import { simulateWorkflowForLane } from '~/utils/workflowSim'
import {
  evaluateModelTaskFit,
  type FitBadge,
  type ModelTaskFitInput,
  type TaskType
} from '~/utils/modelTaskFit'
import type { CatalogModelLike, ModelTierFilter } from '~/utils/modelFitGate'

import hardwarePresetsJson from '~/data/hardwarePresets.json'
import type { HardwareProfile } from '~/types/simulator'
import {
  deleteCustomPreset,
  loadCustomPresets,
  type CustomPresetRecord
} from '~/utils/customPresets'
import { isDefaultOnlyPreset, type PresetHardwareEntry } from '~/utils/defaultSetups'
import {
  PSU_TIER_ORDER,
  PSU_TIERS,
  normalizePsuTier,
  type PsuTier
} from '~/utils/psuPower'
import { getHardwareComponentLinks, isAllowedPriceUrl } from '~/utils/priceLinks'

type ModelPresetWithFit = (typeof modelPresets)[number] & ModelTaskFitInput & CatalogModelLike

const route = useRoute()
const router = useRouter()

const basePresets = hardwarePresetsJson as PresetHardwareEntry[]
const jsonPresetIds = new Set(basePresets.map(p => p.id))

function sanitizeCustomPresets(raw: CustomPresetRecord[]): CustomPresetRecord[] {
  return raw.filter(item => item && item.isCustom === true && !jsonPresetIds.has(item.id))
}

const customPresets = ref<CustomPresetRecord[]>([])
const isHydrated = ref(false)
const isStreaming = ref(false)
const runCounter = ref(0)
const wheelSelectEnabled = ref(true)

const startedStreamRunA = ref(0)
const startedStreamRunB = ref(0)

const fallbackHardware: CustomPresetRecord = {
  id: 'fallback-rig',
  name: 'Fallback Rig',
  mode: 'dedicated',
  vramGb: 16,
  vramBandwidthGBs: 448,
  ramGb: 32,
  ramBandwidthGBs: 89.6,
  estimatedWatts: 250
}

function safeExternalUrl(rawUrl: string | undefined): string {
  if (!rawUrl || !isAllowedPriceUrl(rawUrl)) return '#top'
  return new URL(rawUrl).toString()
}

const wheelAccum = new WeakMap<HTMLElement, number>()

function handleWheelCycle<T>(
  event: WheelEvent,
  values: readonly T[],
  currentValue: T,
  applyValue: (next: T) => void,
  options?: { threshold?: number; disabled?: boolean }
) {
  if (!wheelSelectEnabled.value || options?.disabled || values.length <= 1) return
  if (Math.abs(event.deltaY) < Math.abs(event.deltaX)) return

  event.preventDefault()

  const target = event.currentTarget as HTMLElement | null
  const threshold = options?.threshold ?? 60
  const prev = target ? (wheelAccum.get(target) ?? 0) : 0
  const nextAccum = prev + event.deltaY

  if (Math.abs(nextAccum) < threshold) {
    if (target) wheelAccum.set(target, nextAccum)
    return
  }

  if (target) wheelAccum.set(target, 0)

  const dir = nextAccum > 0 ? 1 : -1
  const currentIdx = values.indexOf(currentValue)
  const safeIdx = currentIdx >= 0 ? currentIdx : 0
  const nextIdx = Math.min(values.length - 1, Math.max(0, safeIdx + dir))

  if (nextIdx !== safeIdx) {
    applyValue(values[nextIdx])
  }
}

const allHardwarePresets = computed<CustomPresetRecord[]>(() => {
  const combined: CustomPresetRecord[] = [...customPresets.value, ...basePresets]
  return combined.length ? combined : [fallbackHardware]
})

const selectableHardwarePresets = computed<CustomPresetRecord[]>(() => {
  const customOnly = customPresets.value.filter(p => !jsonPresetIds.has(p.id))
  if (customOnly.length) return customOnly

  const nonDefaultBase = basePresets.filter(p => !isDefaultOnlyPreset(p))
  return nonDefaultBase.length ? nonDefaultBase : allHardwarePresets.value
})

const regimeLabel: Record<string, string> = {
  'full-vram': 'Full VRAM',
  'hybrid-offload': 'Hybrid Offload',
  'unified': 'Unified Memory',
  'cpu-only': 'CPU-Only'
}

const TASK_LABELS: Record<TaskType, string> = {
  chat: 'Chatbot',
  coding: 'Coding / Tools',
  agent: 'Agente multi-step'
}

const FIT_BADGE_STYLES: Record<FitBadge, { label: string; classes: string; dot: string }> = {
  green: {
    label: 'Green',
    classes: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
    dot: '●'
  },
  yellow: {
    label: 'Yellow',
    classes: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
    dot: '▲'
  },
  red: {
    label: 'Red',
    classes: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
    dot: '■'
  }
}

const TIER_FILTER_OPTIONS: Array<{ value: ModelTierFilter; label: string }> = [
  { value: 'all', label: 'Tutte le taglie' },
  { value: 'micro', label: 'Micro' },
  { value: 'mini', label: 'Mini' },
  { value: 'mid', label: 'Mid' },
  { value: 'heavy', label: 'Heavy' }
]

const BASE_CONTEXT_OPTIONS = [4096, 16384, 32768, 65536, 128000, 262144]
const REPLAY_SPEED_OPTIONS = [10, 12, 15] as const
const EFFORT_OPTIONS = ['low', 'medium', 'high', 'extra', 'max'] as const
const WORKFLOW_IDS = WORKFLOW_PRESETS.map(wf => wf.id)

function formatContextLabel(tokens: number): string {
  const k = Math.round(tokens / 1024)
  return `${k}K`
}

const samplePromptResponse = `// Analisi DX — Split-Screen Inference Check
export function planOffload(vramGb: number, weightGb: number) {
  const ratio = Math.min(1, vramGb / Math.max(weightGb, 1))
  if (ratio >= 0.9) return 'full-vram'
  if (ratio >= 0.45) return 'hybrid-offload'
  return 'memory-bound'
}

// Suggerimento: riduci il contesto o passa a memoria unificata se il TTFT supera la soglia di flow.`

const DX_LOAD_FACTOR = 0.6

type ReasoningEffort = 'low' | 'medium' | 'high' | 'extra' | 'max'
type ReplaySpeed = 10 | 12 | 15
type DifficultyLevel = 1 | 2 | 3 | 4 | 5

function normalizeEffort(raw: unknown): ReasoningEffort {
  if (raw === 'low' || raw === 'high' || raw === 'extra' || raw === 'max') return raw
  return 'medium'
}

function normalizeReplaySpeed(raw: unknown): ReplaySpeed {
  const num = typeof raw === 'number' ? raw : Number(raw)
  if (num === 12 || num === 15) return num
  return 10
}

const EFFORT_CONFIG: Record<
  ReasoningEffort,
  { label: string; level: DifficultyLevel; promptScale: number; outputScale: number; ttftFactor: number }
> = {
  low: { label: 'Low', level: 1, promptScale: 0.85, outputScale: 0.65, ttftFactor: 0.8 },
  medium: { label: 'Medium', level: 2, promptScale: 1, outputScale: 1, ttftFactor: 1 },
  high: { label: 'High', level: 3, promptScale: 1.25, outputScale: 1.65, ttftFactor: 1.35 },
  extra: { label: 'Extra', level: 4, promptScale: 1.5, outputScale: 2.3, ttftFactor: 1.75 },
  max: { label: 'Max', level: 5, promptScale: 1.85, outputScale: 3.2, ttftFactor: 2.25 }
}

interface WorkflowDifficultyTier {
  level: DifficultyLevel
  shortLabel: string
  label: string
  classes: string
  totalIterations: number
}

function getWorkflowDifficulty(wf: WorkflowPreset): WorkflowDifficultyTier {
  const id = (wf.id ?? '').toLowerCase()
  const name = (wf.name ?? '').toLowerCase()
  const badge = (wf.badge ?? '').toLowerCase()
  const totalIterations = wf.steps.reduce((acc, s) => acc + (s.iterations || 1), 0)
  const hasIo = wf.steps.some(s => (s.externalIoSeconds ?? 0) > 0)

  const isFanOut =
    id.includes('research') ||
    id.includes('fan-out') ||
    id.includes('fanout') ||
    name.includes('fan-out') ||
    name.includes('fanout') ||
    badge.includes('fan-out')

  const isDevLoop =
    !isFanOut &&
    (id.includes('dev-loop') || id.includes('loop') || name.includes('loop'))

  if (wf.kind === 'chat' || wf.steps.length <= 1) {
    return {
      level: 1,
      shortLabel: 'L1 · Base',
      label: 'Single-turn',
      classes: 'border-slate-700 bg-slate-800/90 text-slate-300',
      totalIterations
    }
  }
  if (isDevLoop || (!isFanOut && totalIterations >= 8)) {
    return {
      level: 5,
      shortLabel: 'L5 · Loop',
      label: 'Agente iterativo',
      classes: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
      totalIterations
    }
  }
  if (isFanOut || totalIterations >= 5) {
    return {
      level: 4,
      shortLabel: 'L4 · Fan-out',
      label: 'Ricerca parallela',
      classes: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
      totalIterations
    }
  }
  if (wf.steps.length >= 4) {
    return {
      level: 3,
      shortLabel: 'L3 · Review',
      label: 'Agente strutturato',
      classes: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
      totalIterations
    }
  }
  return {
    level: 2,
    shortLabel: hasIo ? 'L2 · RAG' : 'L2 · Flow',
    label: 'Multi-step guidato',
    classes: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
    totalIterations
  }
}

interface CombinedDifficulty {
  score: number
  label: string
  shortLabel: string
  classes: string
}

function getCombinedDifficulty(
  pipelineTier: DifficultyLevel,
  effort: ReasoningEffort
): CombinedDifficulty {
  const effortLevel = EFFORT_CONFIG[effort].level
  const score = pipelineTier + effortLevel

  if (score <= 3) {
    return {
      score,
      label: 'Bassa',
      shortLabel: 'Diff · Bassa',
      classes: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
    }
  }
  if (score <= 5) {
    return {
      score,
      label: 'Moderata',
      shortLabel: 'Diff · Mod',
      classes: 'border-sky-500/40 bg-sky-500/15 text-sky-300'
    }
  }
  if (score <= 7) {
    return {
      score,
      label: 'Alta',
      shortLabel: 'Diff · Alta',
      classes: 'border-amber-500/40 bg-amber-500/15 text-amber-300'
    }
  }
  if (score <= 9) {
    return {
      score,
      label: 'Molto alta',
      shortLabel: 'Diff · 4/5',
      classes: 'border-orange-500/40 bg-orange-500/15 text-orange-300'
    }
  }
  return {
    score,
    label: 'Estrema',
    shortLabel: 'Diff · Max',
    classes: 'border-rose-500/40 bg-rose-500/15 text-rose-300'
  }
}

const psuTier = ref<PsuTier>(normalizePsuTier(route.query.psu, 'gold'))
const reasoningEffort = ref<ReasoningEffort>(normalizeEffort(route.query.effort))
const replaySpeed = ref<ReplaySpeed>(normalizeReplaySpeed(route.query.speed))

const workflowId = ref<string>(
  typeof route.query.wf === 'string'
    ? getWorkflowPresetById(route.query.wf).id
    : DEFAULT_WORKFLOW_ID
)

const activeWorkflow = computed(() => getWorkflowPresetById(workflowId.value))
const activeWorkflowDifficulty = computed(() => getWorkflowDifficulty(activeWorkflow.value))
const combinedDifficulty = computed(() =>
  getCombinedDifficulty(activeWorkflowDifficulty.value.level, reasoningEffort.value)
)

const agentCount = ref<number>(
  clampWorkflowAgents(activeWorkflow.value, route.query.agents)
)

const agentOptions = computed<number[]>(() => {
  const wf = activeWorkflow.value
  if (!wf.scalable || wf.maxAgents <= wf.minAgents) {
    return [wf.defaultAgents]
  }
  const min = Math.max(1, wf.minAgents)
  const max = Math.min(AGENT_COUNT_MAX, wf.maxAgents)
  const list: number[] = []
  for (let n = min; n <= max; n++) {
    list.push(n)
  }
  return list
})

const derivedTaskType = computed<TaskType>(() => {
  const wf = activeWorkflow.value
  const id = (wf.id ?? '').toLowerCase()
  const name = (wf.name ?? '').toLowerCase()
  const tier = activeWorkflowDifficulty.value.level

  if (wf.kind === 'chat' || tier <= 1) return 'chat'
  if (
    id.includes('code') ||
    id.includes('dev') ||
    name.includes('code') ||
    name.includes('codice')
  ) {
    return 'coding'
  }
  return 'agent'
})

const effectiveWorkflow = computed<WorkflowPreset>(() => {
  const cfg = EFFORT_CONFIG[reasoningEffort.value]
  const promptMult = DX_LOAD_FACTOR * cfg.promptScale
  const outputMult = DX_LOAD_FACTOR * cfg.outputScale

  return {
    ...activeWorkflow.value,
    steps: activeWorkflow.value.steps.map(step => ({
      ...step,
      promptTokens:
        step.promptTokens > 0 ? Math.max(1, Math.round(step.promptTokens * promptMult)) : 0,
      outputTokens:
        step.outputTokens > 0 ? Math.max(1, Math.round(step.outputTokens * outputMult)) : 0,
      externalIoSeconds:
        typeof step.externalIoSeconds === 'number'
          ? Number((step.externalIoSeconds * DX_LOAD_FACTOR).toFixed(3))
          : undefined
    }))
  }
})

const initialFallbackId =
  selectableHardwarePresets.value[0]?.id ?? allHardwarePresets.value[0]?.id ?? fallbackHardware.id

const hwAId = ref<string>(
  typeof route.query.a === 'string' && allHardwarePresets.value.some(h => h.id === route.query.a)
    ? route.query.a
    : initialFallbackId
)

const hwBId = ref<string>(
  typeof route.query.b === 'string' && allHardwarePresets.value.some(h => h.id === route.query.b)
    ? route.query.b
    : selectableHardwarePresets.value[1]?.id ?? initialFallbackId
)

const catalogModels = modelPresets as ModelPresetWithFit[]

const vendorOptions = computed<string[]>(() => {
  const set = new Set<string>()
  for (const m of catalogModels) {
    set.add(m.vendor ?? 'Altro')
  }
  return ['all', ...Array.from(set)]
})

const initialModelId =
  typeof route.query.model === 'string' && catalogModels.some(m => m.id === route.query.model)
    ? route.query.model
    : catalogModels[0].id

const hwA = computed<CustomPresetRecord>(
  () => allHardwarePresets.value.find(h => h.id === hwAId.value) ?? selectableHardwarePresets.value[0] ?? fallbackHardware
)
const hwB = computed<CustomPresetRecord>(
  () => allHardwarePresets.value.find(h => h.id === hwBId.value) ?? selectableHardwarePresets.value[0] ?? fallbackHardware
)

function clampContextToModel(value: number, maxCtx: number): number {
  const safe = Number.isFinite(value) ? Math.max(1024, value) : 16384
  return Math.min(safe, maxCtx)
}

const contextTokens = ref<number>(
  typeof route.query.ctx === 'string' && !Number.isNaN(Number(route.query.ctx))
    ? clampContextToModel(Number(route.query.ctx), 128000)
    : 16384
)

const {
  selectedModelId,
  selectedModel,
  vendorFilter,
  tierFilter,
  matchEnabled,
  overrideIds,
  ignoreVendorFilter,
  candidateTierFilter,
  laneA,
  laneB
} = useDualLaneModelSelection({
  models: catalogModels,
  initialModelId,
  hardwareA: hwA,
  hardwareB: hwB,
  task: derivedTaskType,
  contextTokens
})

const activeModelA = computed<ModelPresetWithFit>(
  () => (laneA.effectiveModel.value as ModelPresetWithFit) ?? catalogModels[0]
)
const activeModelB = computed<ModelPresetWithFit>(
  () => (laneB.effectiveModel.value as ModelPresetWithFit) ?? catalogModels[0]
)

const vendorCountsForTier = computed(() => {
  const counts = new Map<string, number>()
  for (const m of catalogModels) {
    if (tierFilter.value !== 'all' && m.tier !== tierFilter.value) continue
    const vendor = m.vendor ?? 'Altro'
    counts.set(vendor, (counts.get(vendor) ?? 0) + 1)
  }
  return counts
})

const tierCountsForVendor = computed(() => {
  const counts = new Map<ModelTierFilter, number>()
  for (const m of catalogModels) {
    if (vendorFilter.value !== 'all' && (m.vendor ?? 'Altro') !== vendorFilter.value) continue
    if (m.tier) counts.set(m.tier, (counts.get(m.tier) ?? 0) + 1)
  }
  return counts
})

const filteredModelsForPicker = computed<ModelPresetWithFit[]>(() =>
  catalogModels.filter(m => {
    const vendorOk =
      vendorFilter.value === 'all' || (m.vendor ?? 'Altro') === vendorFilter.value
    const tierOk = tierFilter.value === 'all' || m.tier === tierFilter.value
    return vendorOk && tierOk
  })
)

const filteredModelIds = computed<string[]>(() =>
  filteredModelsForPicker.value.map(m => m.id)
)

const groupedPickerModels = computed(() => {
  const byGroup = new Map<string, ModelPresetWithFit[]>()
  for (const group of modelGroups) {
    byGroup.set(group, [])
  }
  for (const m of filteredModelsForPicker.value) {
    const groupName = m.group ?? 'Preset storici'
    if (!byGroup.has(groupName)) byGroup.set(groupName, [])
    byGroup.get(groupName)!.push(m)
  }
  return Array.from(byGroup.entries())
    .map(([group, items]) => ({ group, items }))
    .filter(entry => entry.items.length > 0)
})

function resetModelFilters() {
  vendorFilter.value = 'all'
  tierFilter.value = 'all'
}

watch(filteredModelsForPicker, (list) => {
  if (!list.length) return
  if (!list.some(m => m.id === selectedModelId.value)) {
    selectedModelId.value = list[0].id
  }
})

const modelMetaBadge = computed(() => {
  const m = (selectedModel.value ?? catalogModels[0]) as ModelPresetWithFit | undefined
  if (!m) return ''
  const parts: string[] = []
  if (m.quantization) parts.push(m.quantization)
  if (m.architecture === 'moe' && typeof m.paramsActiveB === 'number' && m.paramsActiveB < m.paramsB) {
    parts.push(`${m.paramsActiveB}B attivi`)
  }
  return parts.join(' · ')
})

const maxContextForModel = computed(() => {
  const candidates = [
    (selectedModel.value as ModelPresetWithFit | undefined)?.maxContextTokens,
    activeModelA.value?.maxContextTokens,
    activeModelB.value?.maxContextTokens
  ].filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 1024)
  return candidates.length ? Math.min(...candidates) : 128000
})

const contextOptions = computed(() => {
  const maxCtx = maxContextForModel.value
  const opts = BASE_CONTEXT_OPTIONS.filter(v => v <= maxCtx)
  if (!opts.includes(maxCtx) && maxCtx >= 1024) {
    opts.push(maxCtx)
    opts.sort((a, b) => a - b)
  }
  return opts.length ? opts : [4096]
})

const promptTokens = computed(() => {
  const firstModelStep = effectiveWorkflow.value.steps.find(s => s.promptTokens > 0 || s.outputTokens > 0)
  return firstModelStep?.promptTokens ?? 512
})

const fitA = computed(() =>
  evaluateModelTaskFit(activeModelA.value, {
    hardware: hwA.value,
    task: derivedTaskType.value,
    targetContextTokens: contextTokens.value
  })
)

const fitB = computed(() =>
  evaluateModelTaskFit(activeModelB.value, {
    hardware: hwB.value,
    task: derivedTaskType.value,
    targetContextTokens: contextTokens.value
  })
)

function buildLaneOptions(activeHw: CustomPresetRecord): CustomPresetRecord[] {
  const list = selectableHardwarePresets.value
  if (!activeHw || list.some(item => item.id === activeHw.id)) {
    return list
  }
  return [activeHw, ...list]
}

const optionsForLaneA = computed(() => buildLaneOptions(hwA.value))
const optionsForLaneB = computed(() => buildLaneOptions(hwB.value))
const optionIdsForLaneA = computed(() => optionsForLaneA.value.map(item => item.id))
const optionIdsForLaneB = computed(() => optionsForLaneB.value.map(item => item.id))

const { estimateInference } = useInferenceMath()

const estA = computed(() => {
  if (!hwA.value || !activeModelA.value) return null
  return estimateInference(
    hwA.value,
    activeModelA.value,
    contextTokens.value,
    promptTokens.value,
    1,
    psuTier.value
  )
})

const estB = computed(() => {
  if (!hwB.value || !activeModelB.value) return null
  return estimateInference(
    hwB.value,
    activeModelB.value,
    contextTokens.value,
    promptTokens.value,
    1,
    psuTier.value
  )
})

const showFitGateA = computed(
  () => laneA.canSuggestOverride.value || estA.value?.fitsInMemory === false
)
const showFitGateB = computed(
  () => laneB.canSuggestOverride.value || estB.value?.fitsInMemory === false
)

const simA = computed(() =>
  simulateWorkflowForLane({
    preset: effectiveWorkflow.value,
    hardware: hwA.value,
    activeModel: activeModelA.value,
    modelCatalog: catalogModels,
    baseContextTokens: contextTokens.value,
    psuTier: psuTier.value,
    estimateInference,
    agentCount: agentCount.value
  })
)

const simB = computed(() =>
  simulateWorkflowForLane({
    preset: effectiveWorkflow.value,
    hardware: hwB.value,
    activeModel: activeModelB.value,
    modelCatalog: catalogModels,
    baseContextTokens: contextTokens.value,
    psuTier: psuTier.value,
    estimateInference,
    agentCount: agentCount.value
  })
)

const visualMaxSec = computed(() =>
  Math.max(simA.value.totalWallSec, simB.value.totalWallSec)
)

const anyLaneUsesAtxPsu = computed(() =>
  Boolean(estA.value?.usesAtxPsu || estB.value?.usesAtxPsu)
)

const linksA = computed(() =>
  getHardwareComponentLinks(hwA.value).map(item => ({
    ...item,
    url: safeExternalUrl(item.url),
    storeLinks: item.storeLinks.map(store => ({
      ...store,
      url: safeExternalUrl(store.url)
    }))
  }))
)
const linksB = computed(() =>
  getHardwareComponentLinks(hwB.value).map(item => ({
    ...item,
    url: safeExternalUrl(item.url),
    storeLinks: item.storeLinks.map(store => ({
      ...store,
      url: safeExternalUrl(store.url)
    }))
  }))
)

function poolGbFor(hw: CustomPresetRecord | undefined): number {
  if (!hw) return 0
  const vram = Number.isFinite(hw.vramGb) ? Math.max(0, hw.vramGb) : 0
  const ram = Number.isFinite(hw.ramGb) ? Math.max(0, hw.ramGb) : 0
  if (hw.mode === 'unified') return Math.max(vram, ram)
  if (hw.mode === 'cpu-only') return ram > 0 ? ram : vram
  return vram + ram
}

function poolBreakdownFor(hw: CustomPresetRecord | undefined): string {
  if (!hw) return ''
  const vram = Number.isFinite(hw.vramGb) ? Math.max(0, hw.vramGb) : 0
  const ram = Number.isFinite(hw.ramGb) ? Math.max(0, hw.ramGb) : 0
  if (hw.mode === 'unified') return `Unified ${Math.max(vram, ram)} GB`
  if (hw.mode === 'cpu-only') return `CPU-only ${ram > 0 ? ram : vram} GB RAM`
  return `${vram}G VRAM + ${ram}G RAM`
}

function createFallbackStreamer() {
  return {
    output: ref(''),
    start: (_text: string, _tps: number, _ttft: number) => {},
    stop: () => {},
    reset: () => {}
  }
}

const rawStreamerA = typeof useTokenStreamer === 'function' ? useTokenStreamer() : null
const rawStreamerB = typeof useTokenStreamer === 'function' ? useTokenStreamer() : null

const streamerA = rawStreamerA ?? createFallbackStreamer()
const streamerB = rawStreamerB ?? createFallbackStreamer()

function startLaneStream(lane: 'a' | 'b') {
  const run = runCounter.value
  if (run <= 0) return

  const ttftFactor = EFFORT_CONFIG[reasoningEffort.value].ttftFactor
  if (lane === 'a') {
    if (startedStreamRunA.value === run) return
    startedStreamRunA.value = run
    if (estA.value) {
      streamerA.start?.(samplePromptResponse, estA.value.tps, estA.value.ttftSeconds * ttftFactor)
    }
  } else {
    if (startedStreamRunB.value === run) return
    startedStreamRunB.value = run
    if (estB.value) {
      streamerB.start?.(samplePromptResponse, estB.value.tps, estB.value.ttftSeconds * ttftFactor)
    }
  }
}

function onLaneLastStepReached(payload: { lane: 'a' | 'b' }) {
  if (!isStreaming.value) return
  startLaneStream(payload.lane)
}

function onLaneReset(payload: { lane: 'a' | 'b'; reason: 'stop' | 'steps-change' }) {
  if (payload.lane === 'a') {
    startedStreamRunA.value = 0
    streamerA.reset?.()
  } else {
    startedStreamRunB.value = 0
    streamerB.reset?.()
  }
}

const isRigModalOpen = ref(false)
const modalLane = ref<'a' | 'b'>('a')
const editingPreset = ref<CustomPresetRecord | null>(null)

function openCreateModalFor(lane: 'a' | 'b') {
  modalLane.value = lane
  editingPreset.value = null
  isRigModalOpen.value = true
}

function openEditModalFor(lane: 'a' | 'b') {
  const current = lane === 'a' ? hwA.value : hwB.value
  if (!current?.isCustom) return
  modalLane.value = lane
  editingPreset.value = current
  isRigModalOpen.value = true
}

function confirmDeletePreset(presetName: string): boolean {
  if (!import.meta.client || typeof window.confirm !== 'function') return true
  try {
    return window.confirm(`Eliminare il rig "${presetName}"?`)
  } catch {
    return true
  }
}

function deletePresetFor(lane: 'a' | 'b') {
  const current = lane === 'a' ? hwA.value : hwB.value
  if (!current?.isCustom) return

  if (!confirmDeletePreset(current.name)) return

  try {
    customPresets.value = sanitizeCustomPresets(deleteCustomPreset(current.id))
  } catch {
    customPresets.value = customPresets.value.filter(item => item.id !== current.id)
  }

  const fallbackPool = selectableHardwarePresets.value
  const otherLaneId = lane === 'a' ? hwBId.value : hwAId.value
  const nextId =
    fallbackPool.find(item => item.id !== current.id && item.id !== otherLaneId)?.id ??
    fallbackPool[0]?.id ??
    allHardwarePresets.value[0]?.id ??
    fallbackHardware.id

  if (lane === 'a') hwAId.value = nextId
  else hwBId.value = nextId

  if (editingPreset.value?.id === current.id) {
    editingPreset.value = null
    isRigModalOpen.value = false
  }
}

function onProfileCreated(profile: HardwareProfile, lane: 'a' | 'b') {
  customPresets.value = sanitizeCustomPresets(loadCustomPresets())
  const targetId = allHardwarePresets.value.some(p => p.id === profile.id)
    ? profile.id
    : selectableHardwarePresets.value[0]?.id ?? profile.id

  if (lane === 'a') hwAId.value = targetId
  else hwBId.value = targetId
}

function runBoth() {
  runCounter.value += 1
  startedStreamRunA.value = 0
  startedStreamRunB.value = 0
  streamerA.reset?.()
  streamerB.reset?.()
  isStreaming.value = true

  if (!activeWorkflow.value.deferOutputUntilLastStep) {
    startLaneStream('a')
    startLaneStream('b')
  }
}

function stopBoth() {
  isStreaming.value = false
  startedStreamRunA.value = 0
  startedStreamRunB.value = 0
  streamerA.stop?.()
  streamerB.stop?.()
}

function syncLaneIdsFromQuery() {
  const queryA = typeof route.query.a === 'string' ? route.query.a : ''
  const queryB = typeof route.query.b === 'string' ? route.query.b : ''
  const availableIds = new Set(allHardwarePresets.value.map(h => h.id))

  if (queryA && availableIds.has(queryA)) {
    hwAId.value = queryA
  } else if (!availableIds.has(hwAId.value)) {
    hwAId.value = selectableHardwarePresets.value[0]?.id ?? allHardwarePresets.value[0]?.id ?? fallbackHardware.id
  }

  if (queryB && availableIds.has(queryB)) {
    hwBId.value = queryB
  } else if (!availableIds.has(hwBId.value)) {
    hwBId.value = selectableHardwarePresets.value[1]?.id ?? selectableHardwarePresets.value[0]?.id ?? hwAId.value
  }

  if (typeof route.query.psu === 'string') {
    psuTier.value = normalizePsuTier(route.query.psu, 'gold')
  }

  if (typeof route.query.wf === 'string') {
    workflowId.value = getWorkflowPresetById(route.query.wf).id
  }

  agentCount.value = clampWorkflowAgents(activeWorkflow.value, route.query.agents)

  if (typeof route.query.effort === 'string') {
    reasoningEffort.value = normalizeEffort(route.query.effort)
  }

  if (typeof route.query.speed === 'string') {
    replaySpeed.value = normalizeReplaySpeed(route.query.speed)
  }
}

watch(maxContextForModel, (maxCtx) => {
  if (contextTokens.value > maxCtx) {
    const valid = contextOptions.value
    contextTokens.value = valid[valid.length - 1] ?? maxCtx
  }
})

watch(activeWorkflow, (wf) => {
  agentCount.value = clampWorkflowAgents(wf, agentCount.value)
})

watch(
  [hwAId, hwBId, selectedModelId, () => overrideIds.value.a, () => overrideIds.value.b, workflowId, reasoningEffort, agentCount],
  () => {
    if (!isHydrated.value) return
    stopBoth()
    streamerA.reset?.()
    streamerB.reset?.()
  }
)

onMounted(() => {
  customPresets.value = sanitizeCustomPresets(loadCustomPresets())
  syncLaneIdsFromQuery()
  if (contextTokens.value > maxContextForModel.value) {
    contextTokens.value = maxContextForModel.value
  }
  isHydrated.value = true
})

onUnmounted(() => {
  stopBoth()
})

watch(
  [hwAId, hwBId, selectedModelId, contextTokens, psuTier, workflowId, agentCount, reasoningEffort, replaySpeed],
  ([a, b, model, ctx, psu, wf, agents, effort, speed]) => {
    if (!isHydrated.value || !a || !b) return
    const nextQuery = {
      ...route.query,
      a,
      b,
      model,
      ctx: String(ctx),
      psu,
      wf,
      agents: String(agents),
      effort,
      speed: String(speed)
    }
    if (
      route.query.a === nextQuery.a &&
      route.query.b === nextQuery.b &&
      route.query.model === nextQuery.model &&
      route.query.ctx === nextQuery.ctx &&
      route.query.psu === nextQuery.psu &&
      route.query.wf === nextQuery.wf &&
      route.query.agents === nextQuery.agents &&
      route.query.effort === nextQuery.effort &&
      route.query.speed === nextQuery.speed
    ) {
      return
    }
    router.replace({ query: nextQuery }).catch(() => {})
  }
)
</script>

<template>
  <div id="top" class="min-h-screen bg-slate-950 text-slate-100">
    <header class="sticky top-0 z-20 border-b border-slate-800 bg-slate-900/80 backdrop-blur">
      <div class="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3">
        <div>
          <h1 class="text-lg font-semibold tracking-tight text-white">LLM DX Simulator</h1>
          <p class="text-xs text-slate-400">Confronto A/B su banda, regimi di memoria, TTFT e pipeline</p>
        </div>

        <div class="flex flex-wrap items-center gap-3">
          <div class="flex flex-wrap items-center gap-2">
            <label
              class="flex items-center gap-2 text-xs text-slate-300"
              :title="`${activeWorkflow.description}${wheelSelectEnabled ? ' · Usa la rotella del mouse per scorrere' : ''}`"
            >
              <span>Pipeline</span>
              <select
                v-model="workflowId"
                class="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-sm text-white"
                @wheel="handleWheelCycle($event, WORKFLOW_IDS, workflowId, v => (workflowId = v))"
              >
                <option
                  v-for="wf in WORKFLOW_PRESETS"
                  :key="wf.id"
                  :value="wf.id"
                >
                  {{ wf.name }} ({{ wf.badge }})
                </option>
              </select>
            </label>

            <label
              class="flex items-center gap-2 text-xs text-slate-300"
              :title="
                activeWorkflow.scalable
                  ? `Range pipeline: ${activeWorkflow.minAgents}–${activeWorkflow.maxAgents} agenti`
                  : 'Pipeline lineare: numero agenti fisso'
              "
            >
              <span>Agenti</span>
              <select
                v-model.number="agentCount"
                :disabled="!activeWorkflow.scalable || agentOptions.length <= 1"
                class="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-sm text-white disabled:cursor-not-allowed disabled:opacity-50"
                @wheel="
                  handleWheelCycle($event, agentOptions, agentCount, v => (agentCount = v), {
                    disabled: !activeWorkflow.scalable || agentOptions.length <= 1
                  })
                "
              >
                <option
                  v-for="n in agentOptions"
                  :key="n"
                  :value="n"
                >
                  {{ n }}
                </option>
              </select>
            </label>

            <div class="flex flex-wrap items-center gap-1.5">
              <span
                class="rounded-md border px-2 py-1 text-[11px] font-medium"
                :class="activeWorkflowDifficulty.classes"
                :title="`Pipeline (${activeWorkflow.id}, kind=${activeWorkflow.kind}, iter=${activeWorkflowDifficulty.totalIterations}): ${activeWorkflowDifficulty.label}`"
              >
                {{ activeWorkflowDifficulty.shortLabel }}
              </span>
              <span
                class="rounded-md border border-slate-700 bg-slate-800/90 px-2 py-1 text-[11px] font-medium text-slate-200"
                :title="`Task derivato dalla pipeline: ${TASK_LABELS[derivedTaskType]}`"
              >
                Task · {{ TASK_LABELS[derivedTaskType] }}
              </span>
              <span
                class="rounded-md border border-slate-700 bg-slate-800/90 px-2 py-1 text-[11px] font-medium text-slate-200"
                :title="`Effort: ${EFFORT_CONFIG[reasoningEffort].label}`"
              >
                Effort · {{ EFFORT_CONFIG[reasoningEffort].label }}
              </span>
              <span
                class="rounded-md border px-2 py-1 text-[11px] font-medium"
                :class="combinedDifficulty.classes"
                :title="`Difficoltà combinata (${combinedDifficulty.score}/10): ${combinedDifficulty.label}`"
              >
                {{ combinedDifficulty.shortLabel }}
              </span>
            </div>
          </div>

          <label
            class="flex items-center gap-2 text-xs text-slate-300"
            :title="`Velocità di emulazione visiva rispetto al tempo macchina${wheelSelectEnabled ? ' · Usa la rotella del mouse per scorrere' : ''}`"
          >
            <span>Replay</span>
            <select
              v-model.number="replaySpeed"
              class="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-sm text-white"
              @wheel="handleWheelCycle($event, REPLAY_SPEED_OPTIONS, replaySpeed, v => (replaySpeed = v))"
            >
              <option :value="10">10×</option>
              <option :value="12">12×</option>
              <option :value="15">15×</option>
            </select>
          </label>

          <label
            class="flex items-center gap-2 text-xs text-slate-300"
            :title="`Modula token di prefill/decode e TTFT per simulare il livello di ragionamento${wheelSelectEnabled ? ' · Usa la rotella del mouse per scorrere' : ''}`"
          >
            <span>Effort</span>
            <select
              v-model="reasoningEffort"
              class="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-sm text-white"
              @wheel="handleWheelCycle($event, EFFORT_OPTIONS, reasoningEffort, v => (reasoningEffort = v))"
            >
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="extra">Extra</option>
              <option value="max">Max</option>
            </select>
          </label>

          <!-- Selezione modello globale filtrata (provider + taglia + menu compatto) -->
          <div class="flex flex-col gap-1.5 rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-2">
            <div class="flex flex-wrap items-center gap-2">
              <label
                class="flex items-center gap-2 text-xs text-slate-300"
                :title="wheelSelectEnabled ? 'Usa la rotella del mouse per scorrere i modelli filtrati' : undefined"
              >
                <span>Modello</span>
                <select
                  v-model="selectedModelId"
                  class="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-sm text-white"
                  @wheel="
                    handleWheelCycle(
                      $event,
                      filteredModelIds,
                      selectedModelId,
                      v => (selectedModelId = v),
                      { disabled: filteredModelIds.length <= 1 }
                    )
                  "
                >
                  <option
                    v-if="filteredModelsForPicker.length === 0"
                    disabled
                    :value="selectedModelId"
                  >
                    Nessun modello per {{ vendorFilter }} + {{ tierFilter }}
                  </option>
                  <optgroup
                    v-for="groupEntry in groupedPickerModels"
                    :key="groupEntry.group"
                    :label="groupEntry.group"
                  >
                    <option
                      v-for="m in groupEntry.items"
                      :key="m.id"
                      :value="m.id"
                    >
                      {{ m.name }}{{ m.hint ? ` — ${m.hint}` : '' }}
                    </option>
                  </optgroup>
                </select>
              </label>
              <span
                v-if="modelMetaBadge"
                class="rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-300"
              >
                {{ modelMetaBadge }}
              </span>
              <button
                v-if="filteredModelsForPicker.length === 0"
                type="button"
                class="rounded border border-amber-500/50 bg-amber-500/15 px-2 py-1 text-[10px] font-medium text-amber-200 hover:bg-amber-500/25"
                @click="resetModelFilters"
              >
                Reset filtri
              </button>
            </div>

            <div class="flex flex-wrap items-center gap-1">
              <button
                v-for="vendor in vendorOptions"
                :key="vendor"
                type="button"
                :disabled="vendor !== 'all' && (vendorCountsForTier.get(vendor) ?? 0) === 0"
                class="rounded border px-1.5 py-0.5 text-[10px] font-medium transition disabled:cursor-not-allowed disabled:opacity-35"
                :class="
                  vendorFilter === vendor
                    ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                    : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                "
                @click="vendorFilter = vendor"
              >
                {{ vendor === 'all' ? 'Tutti vendor' : vendor }}
              </button>
              <span class="mx-1 text-slate-700">|</span>
              <button
                v-for="opt in TIER_FILTER_OPTIONS"
                :key="opt.value"
                type="button"
                :disabled="opt.value !== 'all' && (tierCountsForVendor.get(opt.value) ?? 0) === 0"
                class="rounded border px-1.5 py-0.5 text-[10px] font-medium transition disabled:cursor-not-allowed disabled:opacity-35"
                :class="
                  tierFilter === opt.value
                    ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                    : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                "
                @click="tierFilter = opt.value"
              >
                {{ opt.label }}
              </button>
            </div>
          </div>

          <label
            class="flex items-center gap-2 text-xs text-slate-300"
            :title="`Contesto massimo del modello: ${formatContextLabel(maxContextForModel)}${wheelSelectEnabled ? ' · Usa la rotella del mouse per scorrere' : ''}`"
          >
            <span>Contesto</span>
            <select
              v-model.number="contextTokens"
              class="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-sm text-white"
              @wheel="handleWheelCycle($event, contextOptions, contextTokens, v => (contextTokens = v))"
            >
              <option
                v-for="opt in contextOptions"
                :key="opt"
                :value="opt"
              >
                {{ formatContextLabel(opt) }}
              </option>
            </select>
          </label>

          <label
            class="flex items-center gap-2 text-xs text-slate-300"
            :title="anyLaneUsesAtxPsu ? 'Efficienza PSU ATX 80+' : 'Nessuna lane usa PSU ATX: efficienza DC/integrata'"
          >
            <span>PSU</span>
            <select
              v-model="psuTier"
              :disabled="!anyLaneUsesAtxPsu"
              class="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-sm text-white disabled:cursor-not-allowed disabled:opacity-50"
              @wheel="handleWheelCycle($event, PSU_TIER_ORDER, psuTier, v => (psuTier = v), { disabled: !anyLaneUsesAtxPsu })"
            >
              <option
                v-for="tier in PSU_TIER_ORDER"
                :key="tier"
                :value="tier"
              >
                {{ PSU_TIERS[tier].label }}
              </option>
            </select>
          </label>

          <button
            type="button"
            class="rounded-md border px-2.5 py-1.5 text-xs font-medium transition"
            :class="
              wheelSelectEnabled
                ? 'border-sky-500/50 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25'
                : 'border-slate-700 bg-slate-800 text-slate-400 hover:text-slate-200'
            "
            title="Abilita/disabilita cambio opzioni con la rotella del mouse sui menu a tendina"
            @click="wheelSelectEnabled = !wheelSelectEnabled"
          >
            Wheel {{ wheelSelectEnabled ? 'ON' : 'OFF' }}
          </button>

          <button
            type="button"
            class="rounded-md bg-emerald-500 px-3.5 py-1.5 text-sm font-medium text-slate-950 transition hover:bg-emerald-400"
            @click="runBoth"
          >
            Avvia A/B
          </button>

          <button
            type="button"
            class="rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm text-slate-200 transition hover:bg-slate-700"
            @click="stopBoth"
          >
            Stop
          </button>
        </div>
      </div>
    </header>

    <main class="mx-auto grid max-w-7xl grid-cols-1 gap-4 p-4 lg:grid-cols-2">
      <!-- Lane A -->
      <section class="flex flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
          <div class="flex flex-wrap items-center gap-2">
            <span class="rounded bg-sky-500/20 px-2 py-0.5 text-xs font-semibold text-sky-300">LANE A</span>
            <div class="min-w-0">
              <select
                v-model="hwAId"
                class="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-sm text-white"
                :title="hwA?.hint ? `${hwA.name} — ${hwA.hint}` : hwA?.name"
                @wheel="handleWheelCycle($event, optionIdsForLaneA, hwAId, v => (hwAId = v))"
              >
                <option v-for="hw in optionsForLaneA" :key="hw.id" :value="hw.id">
                  {{ hw.isCustom ? `★ ${hw.name}` : hw.name }}
                </option>
              </select>
              <p v-if="hwA?.hint" class="mt-0.5 truncate text-[11px] text-slate-400">
                {{ hwA.hint }}
              </p>
            </div>
            <span
              v-if="hwA?.category"
              class="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase text-slate-300"
            >
              {{ hwA.category }}
            </span>
            <span
              v-if="hwA?.dualGpu?.enabled"
              class="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-medium text-indigo-300"
            >
              2x GPU
            </span>
            <div v-if="hwA?.isCustom" class="flex items-center gap-1">
              <button
                type="button"
                class="rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-200 hover:border-sky-500 hover:text-white"
                title="Modifica configurazione custom"
                @click="openEditModalFor('a')"
              >
                ✎
              </button>
              <button
                type="button"
                class="rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-300 hover:border-rose-500 hover:text-rose-300"
                title="Elimina configurazione custom"
                @click="deletePresetFor('a')"
              >
                🗑
              </button>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <span
              class="rounded-full border px-2.5 py-0.5 text-[11px] font-medium"
              :class="FIT_BADGE_STYLES[fitA.badge].classes"
              :title="fitA.reasons.join(' · ')"
            >
              {{ TASK_LABELS[derivedTaskType] }}: {{ FIT_BADGE_STYLES[fitA.badge].label }}
            </span>
            <span
              v-if="estA"
              class="text-[11px] text-slate-400"
              :title="`Pool totale: ${poolBreakdownFor(hwA)} (${estA.psuLabel})`"
            >
              {{ estA.requiredMemoryGb }} / {{ poolGbFor(hwA) }} GB
            </span>
            <span
              class="rounded-full px-2.5 py-0.5 text-xs font-medium"
              :class="estA?.fitsInMemory ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'"
            >
              {{ regimeLabel?.[estA?.regime ?? 'full-vram'] ?? estA?.regime ?? 'Full VRAM' }} · {{ estA?.fitsInMemory ? 'OK' : 'OOM Risk' }}
            </span>
          </div>
        </div>

        <div class="border-b border-slate-800/70 bg-slate-950/35 px-4 py-2 text-[11px] text-slate-300 space-y-1.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-slate-400">
              Modello attivo: <strong class="text-slate-100">{{ activeModelA.name }}</strong>
              <span v-if="matchEnabled.a && overrideIds.a" class="ml-1 rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] text-sky-300">
                Override lane{{ !laneA.hasLocalFallback.value ? ' · no fallback' : '' }}
              </span>
              <span v-else class="ml-1 text-[10px] text-slate-500">(globale)</span>
            </span>
            <button
              v-if="matchEnabled.a && overrideIds.a"
              type="button"
              class="text-[10px] text-sky-400 hover:underline"
              @click="laneA.setMatchEnabled(false)"
            >
              Ripristina globale
            </button>
          </div>

          <div class="text-slate-400">
            Fit {{ TASK_LABELS[derivedTaskType] }} (stima ~{{ fitA.estimatedFootprintGb }} GB): {{ fitA.reason }}
          </div>

          <div
            v-if="showFitGateA"
            class="rounded-md border border-rose-500/35 bg-rose-500/10 p-2"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-rose-200">
                {{
                  laneA.selectedFit.value.replacementGate.reason ||
                    laneA.selectedFit.value.memoryReason ||
                    `Rischio OOM / memoria insufficiente (${estA?.requiredMemoryGb ?? '?'} / ${poolGbFor(hwA)} GB)`
                }}
              </span>
              <label class="flex cursor-pointer items-center gap-1.5 text-slate-200">
                <input
                  type="checkbox"
                  :checked="matchEnabled.a"
                  class="rounded border-slate-600 bg-slate-900"
                  @change="laneA.setMatchEnabled(($event.target as HTMLInputElement).checked)"
                />
                <span>Vuoi associare un modello più adatto?</span>
              </label>
            </div>

            <div v-if="matchEnabled.a" class="mt-2 space-y-2">
              <div class="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  class="rounded border px-1.5 py-0.5 text-[10px] transition"
                  :class="
                    ignoreVendorFilter.a
                      ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                      : 'border-slate-700 bg-slate-900 text-slate-300'
                  "
                  @click="laneA.setIgnoreVendorFilter(!ignoreVendorFilter.a)"
                >
                  {{ ignoreVendorFilter.a ? 'Tutti i provider' : `Solo ${vendorFilter}` }}
                </button>
                <button
                  v-for="opt in TIER_FILTER_OPTIONS"
                  :key="`a-${opt.value}`"
                  type="button"
                  class="rounded border px-1.5 py-0.5 text-[10px] transition"
                  :class="
                    candidateTierFilter.a === opt.value
                      ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                      : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200'
                  "
                  @click="laneA.setCandidateTierFilter(opt.value)"
                >
                  {{ opt.label }}
                </button>
              </div>

              <div v-if="laneA.hasLocalFallback.value" class="flex flex-wrap gap-1.5">
                <button
                  v-for="cand in laneA.compatibleCandidates.value.slice(0, 6)"
                  :key="cand.modelId"
                  type="button"
                  class="rounded border px-2 py-1 text-[10px] transition"
                  :class="
                    overrideIds.a === cand.modelId
                      ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                      : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500'
                  "
                  @click="laneA.setOverrideModel(cand.modelId)"
                >
                  {{ cand.modelId }} · {{ cand.vendor }} · {{ cand.tier }} · ~{{ cand.estimatedTps }} t/s
                </button>
              </div>
              <div v-else class="text-rose-300">
                Nessun modello locale entra in questo profilo: valuta routing API/cloud o riduci il contesto.
              </div>
            </div>
          </div>
        </div>

        <div class="grid grid-cols-4 gap-2 border-b border-slate-800 bg-slate-950/50 px-4 py-3 text-center">
          <div>
            <div class="text-[11px] text-slate-400">TPS</div>
            <div class="text-base font-semibold text-white">{{ estA?.tps ?? '—' }}</div>
          </div>
          <div>
            <div class="text-[11px] text-slate-400">TTFT</div>
            <div class="text-base font-semibold text-white">{{ estA?.ttftSeconds ?? '—' }}s</div>
          </div>
          <div>
            <div class="text-[11px] text-slate-400">BW Eff.</div>
            <div class="text-base font-semibold text-white">{{ estA?.effectiveBandwidthGBs ?? '—' }} GB/s</div>
          </div>
          <div
            :title="
              estA
                ? `Load ${estA.estimatedWatts}W · Presa ${estA.wallWatts}W (${estA.psuLabel}) · Replay ${replaySpeed}×`
                : undefined
            "
          >
            <div class="text-[11px] text-slate-400">Load</div>
            <div class="text-base font-semibold text-white">{{ estA?.estimatedWatts ?? '—' }}W</div>
            <div v-if="estA" class="text-[10px] text-slate-400">
              {{ estA.wallWatts }}W presa · {{ estA.psuLabel }} · {{ estA.kwhPerHour }} kWh/h
            </div>
          </div>
        </div>

        <WorkflowLaneView
          lane="a"
          :simulation="simA"
          :visual-max-sec="visualMaxSec"
          :replay-speed="replaySpeed"
          :run-id="runCounter"
          :defer-output-until-last-step="activeWorkflow.deferOutputUntilLastStep"
          :output-locked-message="activeWorkflow.outputLockedMessage"
          :stream-output="streamerA?.output?.value || ''"
          stream-placeholder='Premi "Avvia A/B" per simulare lo streaming su Lane A...'
          :is-running="isStreaming"
          @last-step-reached="onLaneLastStepReached"
          @reset="onLaneReset"
        />

        <div class="flex items-center justify-between border-t border-slate-800/80 bg-slate-950/30 px-4 py-2.5">
          <span class="text-[11px] text-slate-400">Setup rapido o personalizzato</span>
          <button
            type="button"
            class="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-700 bg-slate-800 text-sm font-semibold text-slate-200 hover:border-sky-500 hover:text-white"
            title="Aggiungi o configura rig per Lane A"
            @click="openCreateModalFor('a')"
          >
            +
          </button>
        </div>

        <div class="border-t border-slate-800/80 bg-slate-950/50 px-4 py-2.5">
          <div class="mb-1.5 flex items-center justify-between text-[11px] text-slate-400">
            <span>Componenti principali (link esterni)</span>
            <span class="text-[10px] text-slate-500">Prezzi variabili</span>
          </div>
          <ul class="space-y-1.5 text-xs">
            <li
              v-for="item in linksA"
              :key="item.role"
              class="flex items-center justify-between gap-3"
            >
              <span class="min-w-0 truncate text-slate-300">
                <span class="mr-1.5 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
                  {{ item.role }}
                </span>
                {{ item.label }}
              </span>
              <div class="flex shrink-0 flex-wrap items-center gap-1.5">
                <a
                  v-for="store in item.storeLinks"
                  :key="`${item.role}-${store.aggregator}-${store.label}`"
                  :href="store.url"
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  referrerpolicy="no-referrer"
                  :title="store.note || `${store.label}: ${item.query}`"
                  class="rounded border border-slate-700/80 bg-slate-900/90 px-1.5 py-0.5 text-[11px] text-sky-400 hover:border-sky-500/60 hover:underline"
                >
                  {{ store.isOverride ? `${store.sourceLabel ?? 'Sito ufficiale'} →` : store.label }}
                </a>
              </div>
            </li>
          </ul>
        </div>
      </section>

      <!-- Lane B -->
      <section class="flex flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
          <div class="flex flex-wrap items-center gap-2">
            <span class="rounded bg-amber-500/20 px-2 py-0.5 text-xs font-semibold text-amber-300">LANE B</span>
            <div class="min-w-0">
              <select
                v-model="hwBId"
                class="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-sm text-white"
                :title="hwB?.hint ? `${hwB.name} — ${hwB.hint}` : hwB?.name"
                @wheel="handleWheelCycle($event, optionIdsForLaneB, hwBId, v => (hwBId = v))"
              >
                <option v-for="hw in optionsForLaneB" :key="hw.id" :value="hw.id">
                  {{ hw.isCustom ? `★ ${hw.name}` : hw.name }}
                </option>
              </select>
              <p v-if="hwB?.hint" class="mt-0.5 truncate text-[11px] text-slate-400">
                {{ hwB.hint }}
              </p>
            </div>
            <span
              v-if="hwB?.category"
              class="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase text-slate-300"
            >
              {{ hwB.category }}
            </span>
            <span
              v-if="hwB?.dualGpu?.enabled"
              class="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-medium text-indigo-300"
            >
              2x GPU
            </span>
            <div v-if="hwB?.isCustom" class="flex items-center gap-1">
              <button
                type="button"
                class="rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-200 hover:border-amber-500 hover:text-white"
                title="Modifica configurazione custom"
                @click="openEditModalFor('b')"
              >
                ✎
              </button>
              <button
                type="button"
                class="rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-300 hover:border-rose-500 hover:text-rose-300"
                title="Elimina configurazione custom"
                @click="deletePresetFor('b')"
              >
                🗑
              </button>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <span
              class="rounded-full border px-2.5 py-0.5 text-[11px] font-medium"
              :class="FIT_BADGE_STYLES[fitB.badge].classes"
              :title="fitB.reasons.join(' · ')"
            >
              {{ TASK_LABELS[derivedTaskType] }}: {{ FIT_BADGE_STYLES[fitB.badge].label }}
            </span>
            <span
              v-if="estB"
              class="text-[11px] text-slate-400"
              :title="`Pool totale: ${poolBreakdownFor(hwB)} (${estB.psuLabel})`"
            >
              {{ estB.requiredMemoryGb }} / {{ poolGbFor(hwB) }} GB
            </span>
            <span
              class="rounded-full px-2.5 py-0.5 text-xs font-medium"
              :class="estB?.fitsInMemory ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'"
            >
              {{ regimeLabel?.[estB?.regime ?? 'full-vram'] ?? estB?.regime ?? 'Full VRAM' }} · {{ estB?.fitsInMemory ? 'OK' : 'OOM Risk' }}
            </span>
          </div>
        </div>

        <div class="border-b border-slate-800/70 bg-slate-950/35 px-4 py-2 text-[11px] text-slate-300 space-y-1.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-slate-400">
              Modello attivo: <strong class="text-slate-100">{{ activeModelB.name }}</strong>
              <span v-if="matchEnabled.b && overrideIds.b" class="ml-1 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">
                Override lane{{ !laneB.hasLocalFallback.value ? ' · no fallback' : '' }}
              </span>
              <span v-else class="ml-1 text-[10px] text-slate-500">(globale)</span>
            </span>
            <button
              v-if="matchEnabled.b && overrideIds.b"
              type="button"
              class="text-[10px] text-amber-400 hover:underline"
              @click="laneB.setMatchEnabled(false)"
            >
              Ripristina globale
            </button>
          </div>

          <div class="text-slate-400">
            Fit {{ TASK_LABELS[derivedTaskType] }} (stima ~{{ fitB.estimatedFootprintGb }} GB): {{ fitB.reason }}
          </div>

          <div
            v-if="showFitGateB"
            class="rounded-md border border-rose-500/35 bg-rose-500/10 p-2"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-rose-200">
                {{
                  laneB.selectedFit.value.replacementGate.reason ||
                    laneB.selectedFit.value.memoryReason ||
                    `Rischio OOM / memoria insufficiente (${estB?.requiredMemoryGb ?? '?'} / ${poolGbFor(hwB)} GB)`
                }}
              </span>
              <label class="flex cursor-pointer items-center gap-1.5 text-slate-200">
                <input
                  type="checkbox"
                  :checked="matchEnabled.b"
                  class="rounded border-slate-600 bg-slate-900"
                  @change="laneB.setMatchEnabled(($event.target as HTMLInputElement).checked)"
                />
                <span>Vuoi associare un modello più adatto?</span>
              </label>
            </div>

            <div v-if="matchEnabled.b" class="mt-2 space-y-2">
              <div class="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  class="rounded border px-1.5 py-0.5 text-[10px] transition"
                  :class="
                    ignoreVendorFilter.b
                      ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                      : 'border-slate-700 bg-slate-900 text-slate-300'
                  "
                  @click="laneB.setIgnoreVendorFilter(!ignoreVendorFilter.b)"
                >
                  {{ ignoreVendorFilter.b ? 'Tutti i provider' : `Solo ${vendorFilter}` }}
                </button>
                <button
                  v-for="opt in TIER_FILTER_OPTIONS"
                  :key="`b-${opt.value}`"
                  type="button"
                  class="rounded border px-1.5 py-0.5 text-[10px] transition"
                  :class="
                    candidateTierFilter.b === opt.value
                      ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                      : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200'
                  "
                  @click="laneB.setCandidateTierFilter(opt.value)"
                >
                  {{ opt.label }}
                </button>
              </div>

              <div v-if="laneB.hasLocalFallback.value" class="flex flex-wrap gap-1.5">
                <button
                  v-for="cand in laneB.compatibleCandidates.value.slice(0, 6)"
                  :key="cand.modelId"
                  type="button"
                  class="rounded border px-2 py-1 text-[10px] transition"
                  :class="
                    overrideIds.b === cand.modelId
                      ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                      : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500'
                  "
                  @click="laneB.setOverrideModel(cand.modelId)"
                >
                  {{ cand.modelId }} · {{ cand.vendor }} · {{ cand.tier }} · ~{{ cand.estimatedTps }} t/s
                </button>
              </div>
              <div v-else class="text-rose-300">
                Nessun modello locale entra in questo profilo: valuta routing API/cloud o riduci il contesto.
              </div>
            </div>
          </div>
        </div>

        <div class="grid grid-cols-4 gap-2 border-b border-slate-800 bg-slate-950/50 px-4 py-3 text-center">
          <div>
            <div class="text-[11px] text-slate-400">TPS</div>
            <div class="text-base font-semibold text-white">{{ estB?.tps ?? '—' }}</div>
          </div>
          <div>
            <div class="text-[11px] text-slate-400">TTFT</div>
            <div class="text-base font-semibold text-white">{{ estB?.ttftSeconds ?? '—' }}s</div>
          </div>
          <div>
            <div class="text-[11px] text-slate-400">BW Eff.</div>
            <div class="text-base font-semibold text-white">{{ estB?.effectiveBandwidthGBs ?? '—' }} GB/s</div>
          </div>
          <div
            :title="
              estB
                ? `Load ${estB.estimatedWatts}W · Presa ${estB.wallWatts}W (${estB.psuLabel}) · Replay ${replaySpeed}×`
                : undefined
            "
          >
            <div class="text-[11px] text-slate-400">Load</div>
            <div class="text-base font-semibold text-white">{{ estB?.estimatedWatts ?? '—' }}W</div>
            <div v-if="estB" class="text-[10px] text-slate-400">
              {{ estB.wallWatts }}W presa · {{ estB.psuLabel }} · {{ estB.kwhPerHour }} kWh/h
            </div>
          </div>
        </div>

        <WorkflowLaneView
          lane="b"
          :simulation="simB"
          :visual-max-sec="visualMaxSec"
          :replay-speed="replaySpeed"
          :run-id="runCounter"
          :defer-output-until-last-step="activeWorkflow.deferOutputUntilLastStep"
          :output-locked-message="activeWorkflow.outputLockedMessage"
          :stream-output="streamerB?.output?.value || ''"
          stream-placeholder='Premi "Avvia A/B" per simulare lo streaming su Lane B...'
          :is-running="isStreaming"
          @last-step-reached="onLaneLastStepReached"
          @reset="onLaneReset"
        />

        <div class="flex items-center justify-between border-t border-slate-800/80 bg-slate-950/30 px-4 py-2.5">
          <span class="text-[11px] text-slate-400">Setup rapido o personalizzato</span>
          <button
            type="button"
            class="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-700 bg-slate-800 text-sm font-semibold text-slate-200 hover:border-amber-500 hover:text-white"
            title="Aggiungi o configura rig per Lane B"
            @click="openCreateModalFor('b')"
          >
            +
          </button>
        </div>

        <div class="border-t border-slate-800/80 bg-slate-950/50 px-4 py-2.5">
          <div class="mb-1.5 flex items-center justify-between text-[11px] text-slate-400">
            <span>Componenti principali (link esterni)</span>
            <span class="text-[10px] text-slate-500">Prezzi variabili</span>
          </div>
          <ul class="space-y-1.5 text-xs">
            <li
              v-for="item in linksB"
              :key="item.role"
              class="flex items-center justify-between gap-3"
            >
              <span class="min-w-0 truncate text-slate-300">
                <span class="mr-1.5 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
                  {{ item.role }}
                </span>
                {{ item.label }}
              </span>
              <div class="flex shrink-0 flex-wrap items-center gap-1.5">
                <a
                  v-for="store in item.storeLinks"
                  :key="`${item.role}-${store.aggregator}-${store.label}`"
                  :href="store.url"
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  referrerpolicy="no-referrer"
                  :title="store.note || `${store.label}: ${item.query}`"
                  class="rounded border border-slate-700/80 bg-slate-900/90 px-1.5 py-0.5 text-[11px] text-amber-400 hover:border-amber-500/60 hover:underline"
                >
                  {{ store.isOverride ? `${store.sourceLabel ?? 'Sito ufficiale'} →` : store.label }}
                </a>
              </div>
            </li>
          </ul>
        </div>
      </section>
    </main>

    <RigSetupModal
      :open="isRigModalOpen"
      :lane="modalLane"
      :initial-profile="editingPreset"
      @close="isRigModalOpen = false"
      @created="onProfileCreated"
    />
  </div>
</template>