<script setup lang="ts">
import { modelGroups, modelPresets } from '~/data/modelPresets'
import {
  DEFAULT_WORKFLOW_ID,
  WORKFLOW_PRESETS,
  getWorkflowPresetById
} from '~/data/workflowPresets'
import { useInferenceMath } from '~/composables/useInferenceMath'
import { useTokenStreamer } from '~/composables/useTokenStreamer'
import RigSetupModal from '~/components/RigSetupModal.vue'
import WorkflowLaneView from '~/components/WorkflowLaneView.vue'
import { simulateWorkflowForLane } from '~/utils/workflowSim'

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
import {
  getHardwareComponentLinks,
  type PriceAggregator
} from '~/utils/priceLinks'

const route = useRoute()
const router = useRouter()

const basePresets = hardwarePresetsJson as PresetHardwareEntry[]
const jsonPresetIds = new Set(basePresets.map(p => p.id))

const customPresets = ref<CustomPresetRecord[]>([])
const isHydrated = ref(false)
const isStreaming = ref(false)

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

const ALLOWED_PRICE_HOSTS = new Set([
  'www.idealo.it',
  'idealo.it',
  'geizhals.de',
  'www.geizhals.de',
  'www.trovaprezzi.it',
  'trovaprezzi.it'
])

function safeExternalUrl(rawUrl: string | undefined): string {
  if (!rawUrl) return '#top'
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:') return '#top'
    const host = parsed.hostname.toLowerCase()
    return ALLOWED_PRICE_HOSTS.has(host) ? parsed.toString() : '#top'
  } catch {
    return '#top'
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

const BASE_CONTEXT_OPTIONS = [4096, 16384, 32768, 65536, 128000, 262144]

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

const psuTier = ref<PsuTier>(normalizePsuTier(route.query.psu, 'gold'))
const priceAggregator = ref<PriceAggregator>('idealo')

const workflowId = ref<string>(
  typeof route.query.wf === 'string'
    ? getWorkflowPresetById(route.query.wf).id
    : DEFAULT_WORKFLOW_ID
)

const activeWorkflow = computed(() => getWorkflowPresetById(workflowId.value))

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

const modelId = ref<string>(
  typeof route.query.model === 'string' && modelPresets.some(m => m.id === route.query.model)
    ? route.query.model
    : modelPresets[0].id
)

const activeModel = computed(
  () => modelPresets.find(m => m.id === modelId.value) ?? modelPresets[0]
)

const modelMetaBadge = computed(() => {
  const m = activeModel.value
  if (!m) return ''
  const parts: string[] = []
  if (m.quantization) parts.push(m.quantization)
  if (m.architecture === 'moe' && typeof m.paramsActiveB === 'number' && m.paramsActiveB < m.paramsB) {
    parts.push(`${m.paramsActiveB}B attivi`)
  }
  return parts.join(' · ')
})

const maxContextForModel = computed(() => {
  const raw = activeModel.value?.maxContextTokens
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 1024 ? raw : 128000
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

function clampContextToModel(value: number, maxCtx: number): number {
  const safe = Number.isFinite(value) ? Math.max(1024, value) : 16384
  return Math.min(safe, maxCtx)
}

const contextTokens = ref<number>(
  typeof route.query.ctx === 'string' && !Number.isNaN(Number(route.query.ctx))
    ? clampContextToModel(Number(route.query.ctx), maxContextForModel.value)
    : clampContextToModel(16384, maxContextForModel.value)
)

const promptTokens = computed(() => {
  const firstModelStep = activeWorkflow.value.steps.find(s => s.promptTokens > 0 || s.outputTokens > 0)
  return firstModelStep?.promptTokens ?? 512
})

const hwA = computed<CustomPresetRecord>(
  () => allHardwarePresets.value.find(h => h.id === hwAId.value) ?? selectableHardwarePresets.value[0] ?? fallbackHardware
)
const hwB = computed<CustomPresetRecord>(
  () => allHardwarePresets.value.find(h => h.id === hwBId.value) ?? selectableHardwarePresets.value[0] ?? fallbackHardware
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

const { estimateInference } = useInferenceMath()

const estA = computed(() => {
  if (!hwA.value || !activeModel.value) return null
  return estimateInference(
    hwA.value,
    activeModel.value,
    contextTokens.value,
    promptTokens.value,
    1,
    psuTier.value
  )
})

const estB = computed(() => {
  if (!hwB.value || !activeModel.value) return null
  return estimateInference(
    hwB.value,
    activeModel.value,
    contextTokens.value,
    promptTokens.value,
    1,
    psuTier.value
  )
})

const simA = computed(() =>
  simulateWorkflowForLane({
    preset: activeWorkflow.value,
    hardware: hwA.value,
    activeModel: activeModel.value,
    modelCatalog: modelPresets,
    baseContextTokens: contextTokens.value,
    psuTier: psuTier.value,
    estimateInference
  })
)

const simB = computed(() =>
  simulateWorkflowForLane({
    preset: activeWorkflow.value,
    hardware: hwB.value,
    activeModel: activeModel.value,
    modelCatalog: modelPresets,
    baseContextTokens: contextTokens.value,
    psuTier: psuTier.value,
    estimateInference
  })
)

const visualMaxSec = computed(() =>
  Math.max(simA.value.totalWallSec, simB.value.totalWallSec)
)

const anyLaneUsesAtxPsu = computed(() =>
  Boolean(estA.value?.usesAtxPsu || estB.value?.usesAtxPsu)
)

const linksA = computed(() =>
  getHardwareComponentLinks(hwA.value, priceAggregator.value).map(item => ({
    ...item,
    url: safeExternalUrl(item.url)
  }))
)
const linksB = computed(() =>
  getHardwareComponentLinks(hwB.value, priceAggregator.value).map(item => ({
    ...item,
    url: safeExternalUrl(item.url)
  }))
)

function poolGbFor(hw: CustomPresetRecord | undefined): number {
  if (!hw) return 0
  const vram = Number.isFinite(hw.vramGb) ? Math.max(0, hw.vramGb) : 0
  const ram = Number.isFinite(hw.ramGb) ? Math.max(0, hw.ramGb) : 0
  return hw.mode === 'unified' ? Math.max(vram, ram) : vram + ram
}

function createFallbackStreamer() {
  return {
    output: ref(''),
    start: (_text: string, _tps: number, _ttft: number) => {},
    stop: () => {}
  }
}

const rawStreamerA = typeof useTokenStreamer === 'function' ? useTokenStreamer() : null
const rawStreamerB = typeof useTokenStreamer === 'function' ? useTokenStreamer() : null

const streamerA = rawStreamerA ?? createFallbackStreamer()
const streamerB = rawStreamerB ?? createFallbackStreamer()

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
    customPresets.value = deleteCustomPreset(current.id)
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
  customPresets.value = loadCustomPresets()
  const targetId = allHardwarePresets.value.some(p => p.id === profile.id)
    ? profile.id
    : selectableHardwarePresets.value[0]?.id ?? profile.id

  if (lane === 'a') hwAId.value = targetId
  else hwBId.value = targetId
}

function runBoth() {
  isStreaming.value = true
  if (estA.value) {
    streamerA.start?.(samplePromptResponse, estA.value.tps, estA.value.ttftSeconds)
  }
  if (estB.value) {
    streamerB.start?.(samplePromptResponse, estB.value.tps, estB.value.ttftSeconds)
  }
}

function stopBoth() {
  isStreaming.value = false
  streamerA.stop?.()
  streamerB.stop?.()
}

function syncLaneIdsFromQuery() {
  const queryA = typeof route.query.a === 'string' ? route.query.a : ''
  const queryB = typeof route.query.b === 'string' ? route.query.b : ''

  if (queryA && allHardwarePresets.value.some(h => h.id === queryA)) {
    hwAId.value = queryA
  } else if (!allHardwarePresets.value.some(h => h.id === hwAId.value)) {
    hwAId.value = selectableHardwarePresets.value[0]?.id ?? allHardwarePresets.value[0]?.id ?? fallbackHardware.id
  }

  if (queryB && allHardwarePresets.value.some(h => h.id === queryB)) {
    hwBId.value = queryB
  } else if (!allHardwarePresets.value.some(h => h.id === hwBId.value)) {
    hwBId.value = selectableHardwarePresets.value[1]?.id ?? selectableHardwarePresets.value[0]?.id ?? hwAId.value
  }

  if (typeof route.query.psu === 'string') {
    psuTier.value = normalizePsuTier(route.query.psu, 'gold')
  }

  if (typeof route.query.wf === 'string') {
    workflowId.value = getWorkflowPresetById(route.query.wf).id
  }
}

watch(maxContextForModel, (maxCtx) => {
  if (contextTokens.value > maxCtx) {
    const valid = contextOptions.value
    contextTokens.value = valid[valid.length - 1] ?? maxCtx
  }
})

watch([hwAId, hwBId, modelId, workflowId], () => {
  if (!isHydrated.value) return
  stopBoth()
})

onMounted(() => {
  customPresets.value = loadCustomPresets()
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
  [hwAId, hwBId, modelId, contextTokens, psuTier, workflowId],
  ([a, b, model, ctx, psu, wf]) => {
    if (!isHydrated.value || !a || !b) return
    const nextQuery = {
      ...route.query,
      a,
      b,
      model,
      ctx: String(ctx),
      psu,
      wf
    }
    if (
      route.query.a === nextQuery.a &&
      route.query.b === nextQuery.b &&
      route.query.model === nextQuery.model &&
      route.query.ctx === nextQuery.ctx &&
      route.query.psu === nextQuery.psu &&
      route.query.wf === nextQuery.wf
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
          <label
            class="flex items-center gap-2 text-xs text-slate-300"
            :title="activeWorkflow.description"
          >
            <span>Pipeline</span>
            <select
              v-model="workflowId"
              class="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-sm text-white"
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

          <label class="flex items-center gap-2 text-xs text-slate-300">
            <span>Modello</span>
            <select
              v-model="modelId"
              class="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-sm text-white"
            >
              <optgroup
                v-for="group in modelGroups"
                :key="group"
                :label="group"
              >
                <option
                  v-for="m in modelPresets.filter(item => (item.group ?? 'Preset storici') === group)"
                  :key="m.id"
                  :value="m.id"
                >
                  {{ m.name }}{{ m.hint ? ` — ${m.hint}` : '' }}
                </option>
              </optgroup>
            </select>
            <span
              v-if="modelMetaBadge"
              class="hidden rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-300 xl:inline-block"
            >
              {{ modelMetaBadge }}
            </span>
          </label>

          <label
            class="flex items-center gap-2 text-xs text-slate-300"
            :title="`Contesto massimo del modello: ${formatContextLabel(maxContextForModel)}`"
          >
            <span>Contesto</span>
            <select
              v-model.number="contextTokens"
              class="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-sm text-white"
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

          <label class="flex items-center gap-2 text-xs text-slate-300">
            <span>Prezzi</span>
            <select
              v-model="priceAggregator"
              class="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-sm text-white"
            >
              <option value="idealo">idealo</option>
              <option value="geizhals">Geizhals</option>
              <option value="trovaprezzi">Trovaprezzi</option>
            </select>
          </label>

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
            <select
              v-model="hwAId"
              class="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-sm text-white"
            >
              <option v-for="hw in optionsForLaneA" :key="hw.id" :value="hw.id">
                {{ hw.isCustom ? `★ ${hw.name}` : hw.name }}
              </option>
            </select>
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
            <span v-if="estA" class="text-[11px] text-slate-400">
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
          <div>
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
          :stream-output="streamerA?.output?.value || ''"
          stream-placeholder='Premi "Avvia A/B" per simulare lo streaming su Lane A...'
          :is-running="isStreaming"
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
          <ul class="space-y-1 text-xs">
            <li
              v-for="item in linksA"
              :key="item.role"
              class="flex items-center justify-between gap-2"
            >
              <span class="truncate text-slate-300">
                <span class="mr-1.5 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
                  {{ item.role }}
                </span>
                {{ item.label }}
              </span>
              <a
                :href="item.url"
                target="_blank"
                rel="noopener noreferrer nofollow"
                referrerpolicy="no-referrer"
                class="shrink-0 text-[11px] text-sky-400 hover:underline"
              >
                Cerca →
              </a>
            </li>
          </ul>
        </div>
      </section>

      <!-- Lane B -->
      <section class="flex flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
          <div class="flex flex-wrap items-center gap-2">
            <span class="rounded bg-amber-500/20 px-2 py-0.5 text-xs font-semibold text-amber-300">LANE B</span>
            <select
              v-model="hwBId"
              class="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-sm text-white"
            >
              <option v-for="hw in optionsForLaneB" :key="hw.id" :value="hw.id">
                {{ hw.isCustom ? `★ ${hw.name}` : hw.name }}
              </option>
            </select>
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
            <span v-if="estB" class="text-[11px] text-slate-400">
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
          <div>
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
          :stream-output="streamerB?.output?.value || ''"
          stream-placeholder='Premi "Avvia A/B" per simulare lo streaming su Lane B...'
          :is-running="isStreaming"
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
          <ul class="space-y-1 text-xs">
            <li
              v-for="item in linksB"
              :key="item.role"
              class="flex items-center justify-between gap-2"
            >
              <span class="truncate text-slate-300">
                <span class="mr-1.5 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
                  {{ item.role }}
                </span>
                {{ item.label }}
              </span>
              <a
                :href="item.url"
                target="_blank"
                rel="noopener noreferrer nofollow"
                referrerpolicy="no-referrer"
                class="shrink-0 text-[11px] text-amber-400 hover:underline"
              >
                Cerca →
              </a>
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