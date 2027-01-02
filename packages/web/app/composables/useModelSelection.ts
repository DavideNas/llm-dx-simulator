import { computed, ref, watch, type Ref } from 'vue'
import type { HardwareProfile } from '~/types/simulator'
import { useInferenceMath } from '~/composables/useInferenceMath'
import {
  assessModelForHardware,
  rankModelsForDevice,
  type AgentTaskKind,
  type CatalogModelLike,
  type ModelFitAssessment,
  type ModelTierFilter,
  type TaskFitRating
} from '~/utils/modelFitGate'

export type LaneId = 'a' | 'b'

const TIER_RANK: Record<ModelFitAssessment['tier'], number> = {
  native: 2,
  constrained: 1,
  incompatible: 0
}

const TASK_RANK: Record<TaskFitRating, number> = {
  green: 2,
  yellow: 1,
  red: 0
}

function compareFallbackCandidates(a: ModelFitAssessment, b: ModelFitAssessment): number {
  const gateDiff = Number(a.replacementGate.shouldSuggest) - Number(b.replacementGate.shouldSuggest)
  if (gateDiff !== 0) return gateDiff

  const tierDiff = TIER_RANK[b.tier] - TIER_RANK[a.tier]
  if (tierDiff !== 0) return tierDiff

  const taskDiff = TASK_RANK[b.taskFit] - TASK_RANK[a.taskFit]
  if (taskDiff !== 0) return taskDiff

  return b.score - a.score
}

export function useDualLaneModelSelection(params: {
  models: CatalogModelLike[]
  initialModelId: string
  hardwareA: Ref<HardwareProfile>
  hardwareB: Ref<HardwareProfile>
  task: Ref<AgentTaskKind>
  contextTokens: Ref<number>
}) {
  const { models, initialModelId, hardwareA, hardwareB, task, contextTokens } = params
  const { estimateInference } = useInferenceMath()

  // Scelta principale (globale): non viene mai sovrascritta dagli override di lane.
  const selectedModelId = ref<string>(initialModelId)

  // Filtri a chip/pulsanti per la tendina globale (evitano liste infinite).
  const vendorFilter = ref<string>('all')
  const tierFilter = ref<ModelTierFilter>('all')

  // Stato opt-in e override indipendenti per Lane A e Lane B.
  const matchEnabled = ref<Record<LaneId, boolean>>({ a: false, b: false })
  const overrideIds = ref<Record<LaneId, string | null>>({ a: null, b: null })

  // Espansione granulare per lane: di default ignora il vendor globale e apre su tutte le taglie.
  const ignoreVendorFilter = ref<Record<LaneId, boolean>>({ a: true, b: true })
  const candidateTierFilter = ref<Record<LaneId, ModelTierFilter>>({ a: 'all', b: 'all' })

  const selectedModel = computed<CatalogModelLike>(
    () => models.find(m => m.id === selectedModelId.value) ?? models[0]
  )

  function buildLaneState(lane: LaneId, hwRef: Ref<HardwareProfile>) {
    const selectedFit = computed(() =>
      assessModelForHardware({
        model: selectedModel.value,
        hardware: hwRef.value,
        task: task.value,
        contextTokens: contextTokens.value,
        estimateInference
      })
    )

    // Non scatta mai per solo taskFit === 'yellow' (né 'red' se memoria/banda/guardia sono ok).
    const canSuggestOverride = computed(() => selectedFit.value.replacementGate.shouldSuggest)

    const rankedCandidates = computed(() =>
      rankModelsForDevice({
        models,
        hardware: hwRef.value,
        task: task.value,
        contextTokens: contextTokens.value,
        estimateInference,
        vendorFilter: vendorFilter.value,
        tierFilter: candidateTierFilter.value[lane],
        ignoreVendorFilter: ignoreVendorFilter.value[lane]
      })
    )

    const compatibleCandidates = computed(() => {
      const nonIncompatible = rankedCandidates.value.filter(item => item.tier !== 'incompatible')
      const healthy = nonIncompatible.filter(item => !item.replacementGate.shouldSuggest)
      const pool = healthy.length > 0 ? healthy : nonIncompatible

      const withoutCurrent = pool.filter(item => item.modelId !== selectedModel.value.id)
      const sorted = (withoutCurrent.length > 0 ? withoutCurrent : pool).slice()
      sorted.sort(compareFallbackCandidates)
      return sorted
    })

    const hasLocalFallback = computed(() => compatibleCandidates.value.length > 0)

    const effectiveModel = computed<CatalogModelLike>(() => {
      const overrideId = overrideIds.value[lane]
      if (!canSuggestOverride.value || !matchEnabled.value[lane] || !overrideId) {
        return selectedModel.value
      }
      return models.find(m => m.id === overrideId) ?? selectedModel.value
    })

    const effectiveFit = computed(() =>
      assessModelForHardware({
        model: effectiveModel.value,
        hardware: hwRef.value,
        task: task.value,
        contextTokens: contextTokens.value,
        estimateInference
      })
    )

    // Se il modello selezionato non attiva più la guardia di override, disattiva l'override automatico.
    watch(
      [
        hwRef,
        task,
        contextTokens,
        selectedModelId,
        () => matchEnabled.value[lane],
        () => ignoreVendorFilter.value[lane],
        () => candidateTierFilter.value[lane]
      ],
      () => {
        if (!matchEnabled.value[lane]) {
          overrideIds.value = { ...overrideIds.value, [lane]: null }
          return
        }

        if (!canSuggestOverride.value) {
          matchEnabled.value = { ...matchEnabled.value, [lane]: false }
          overrideIds.value = { ...overrideIds.value, [lane]: null }
          return
        }

        const currentOverride = overrideIds.value[lane]
        const stillValid =
          Boolean(currentOverride) &&
          compatibleCandidates.value.some(c => c.modelId === currentOverride)

        if (!stillValid) {
          const nextId = compatibleCandidates.value[0]?.modelId ?? null
          overrideIds.value = { ...overrideIds.value, [lane]: nextId }
        }
      }
    )

    function setMatchEnabled(enabled: boolean) {
      if (!enabled || !canSuggestOverride.value) {
        matchEnabled.value = { ...matchEnabled.value, [lane]: false }
        overrideIds.value = { ...overrideIds.value, [lane]: null }
        return
      }

      matchEnabled.value = { ...matchEnabled.value, [lane]: true }
      if (!overrideIds.value[lane]) {
        overrideIds.value = {
          ...overrideIds.value,
          [lane]: compatibleCandidates.value[0]?.modelId ?? null
        }
      }
    }

    function setOverrideModel(modelId: string | null) {
      if (!modelId || !canSuggestOverride.value) {
        matchEnabled.value = { ...matchEnabled.value, [lane]: false }
        overrideIds.value = { ...overrideIds.value, [lane]: null }
        return
      }
      matchEnabled.value = { ...matchEnabled.value, [lane]: true }
      overrideIds.value = { ...overrideIds.value, [lane]: modelId }
    }

    function setIgnoreVendorFilter(ignore: boolean) {
      ignoreVendorFilter.value = { ...ignoreVendorFilter.value, [lane]: ignore }
    }

    function setCandidateTierFilter(tier: ModelTierFilter) {
      candidateTierFilter.value = { ...candidateTierFilter.value, [lane]: tier }
    }

    return {
      selectedFit,
      canSuggestOverride,
      rankedCandidates,
      compatibleCandidates,
      hasLocalFallback,
      effectiveModel,
      effectiveFit,
      setMatchEnabled,
      setOverrideModel,
      setIgnoreVendorFilter,
      setCandidateTierFilter
    }
  }

  const laneA = buildLaneState('a', hardwareA)
  const laneB = buildLaneState('b', hardwareB)

  return {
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
  }
}