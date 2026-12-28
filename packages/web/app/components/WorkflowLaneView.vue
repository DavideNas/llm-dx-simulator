<script setup lang="ts">
import type { SimulatedWorkflowStep, WorkflowSimulationResult } from '~/utils/workflowSim'

const props = withDefaults(
  defineProps<{
    lane: 'a' | 'b'
    simulation: WorkflowSimulationResult
    streamOutput: string
    streamPlaceholder?: string
    isRunning?: boolean
    loopPlayback?: boolean
    visualMaxSec?: number
    replaySpeed?: number // 10 | 12 | 15 (default 10)
    runId?: number
  }>(),
  {
    streamPlaceholder: 'Premi "Avvia A/B" per simulare...',
    isRunning: false,
    loopPlayback: false,
    visualMaxSec: undefined,
    replaySpeed: 10,
    runId: 0
  }
)

function computeStepDurationMs(step: SimulatedWorkflowStep): number {
  const speed = Math.max(1, Number.isFinite(props.replaySpeed) ? props.replaySpeed : 10)
  const rawMs = ((step.totalSec || 0.25) / speed) * 1000
  return Math.max(250, Math.round(rawMs))
}

type ViewMode = 'diagram' | 'output' | 'split'

const viewMode = ref<ViewMode>('split')
const selectedStepId = ref<string | null>(null)
const activeStepIdx = ref<number>(0)
const isCompleted = ref<boolean>(false)

let replayTimer: ReturnType<typeof setTimeout> | null = null
let runToken = 0

function clearReplayTimer() {
  if (replayTimer) {
    clearTimeout(replayTimer)
    replayTimer = null
  }
}

function scheduleNextStep(token: number) {
  clearReplayTimer()
  if (!props.isRunning || isCompleted.value || !props.simulation.steps.length) return

  const steps = props.simulation.steps
  const current = steps[activeStepIdx.value] ?? steps[0]
  const durationMs = computeStepDurationMs(current)

  replayTimer = setTimeout(() => {
    if (token !== runToken || !props.isRunning) return

    const isLast = activeStepIdx.value >= steps.length - 1
    if (isLast && !props.loopPlayback) {
      isCompleted.value = true
      clearReplayTimer()
      return
    }

    const nextIdx = (activeStepIdx.value + 1) % steps.length
    activeStepIdx.value = nextIdx
    selectedStepId.value = steps[nextIdx]?.id ?? selectedStepId.value
    scheduleNextStep(token)
  }, durationMs)
}

watch(
  [() => props.isRunning, () => props.runId],
  ([running]) => {
    runToken += 1
    const currentToken = runToken
    clearReplayTimer()

    if (running) {
      isCompleted.value = false
      activeStepIdx.value = 0
      const firstId = props.simulation.steps[0]?.id
      if (firstId) selectedStepId.value = firstId
      scheduleNextStep(currentToken)
    } else {
      isCompleted.value = false
    }
  },
  { immediate: true }
)

watch(
  () => props.replaySpeed,
  () => {
    if (!props.isRunning || isCompleted.value || !props.simulation.steps.length) return
    scheduleNextStep(runToken)
  }
)

watch(
  () => props.simulation.steps,
  (steps) => {
    runToken += 1
    const currentToken = runToken
    clearReplayTimer()
    activeStepIdx.value = 0
    isCompleted.value = false

    if (!steps.length) {
      selectedStepId.value = null
      return
    }
    if (!selectedStepId.value || !steps.some(s => s.id === selectedStepId.value)) {
      selectedStepId.value = props.simulation.bottleneckStepId ?? steps[0].id
    }
    if (props.isRunning) scheduleNextStep(currentToken)
  },
  { immediate: true }
)

onUnmounted(() => {
  runToken += 1
  clearReplayTimer()
})

const isActivelyRunning = computed(() => Boolean(props.isRunning && !isCompleted.value))

const isChatMode = computed(
  () => props.simulation.kind === 'chat' || props.simulation.steps.length <= 1
)

const is2x2Mode = computed(() => !isChatMode.value && props.simulation.steps.length === 4)

const topRowSteps = computed(() => props.simulation.steps.slice(0, 2))
const bottomRowSteps = computed(() => props.simulation.steps.slice(2, 4))
const bridgeStep = computed(() => props.simulation.steps[2] ?? null)

const selectedStep = computed<SimulatedWorkflowStep | null>(() => {
  if (!selectedStepId.value) return props.simulation.steps[0] ?? null
  return props.simulation.steps.find(s => s.id === selectedStepId.value) ?? props.simulation.steps[0] ?? null
})

const accent = computed(() =>
  props.lane === 'a'
    ? {
        ring: 'border-sky-400/80 shadow-[0_0_0_1px_rgba(56,189,248,0.35)]',
        handoff: 'border-emerald-400/80 shadow-[0_0_14px_rgba(52,211,153,0.22)]',
        pill: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
        trace: '#38bdf8',
        bar: 'bg-sky-400',
        tabActive: 'bg-sky-500/20 text-sky-200 border-sky-500/40'
      }
    : {
        ring: 'border-amber-400/80 shadow-[0_0_0_1px_rgba(251,191,36,0.35)]',
        handoff: 'border-emerald-400/80 shadow-[0_0_14px_rgba(52,211,153,0.22)]',
        pill: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
        trace: '#fbbf24',
        bar: 'bg-amber-400',
        tabActive: 'bg-amber-500/20 text-amber-200 border-amber-500/40'
      }
)

function stepPercent(step: SimulatedWorkflowStep): number {
  const refTotal =
    typeof props.visualMaxSec === 'number' && Number.isFinite(props.visualMaxSec) && props.visualMaxSec > 0
      ? Math.max(props.simulation.totalWallSec, props.visualMaxSec)
      : props.simulation.totalWallSec
  const total = Math.max(refTotal, 0.01)
  return Math.max(6, Math.min(100, Math.round((step.totalSec / total) * 100)))
}

function regimeClasses(step: SimulatedWorkflowStep): string {
  if (!step.fitsInMemory) return 'border-rose-500/50 bg-rose-500/10 text-rose-300'
  if (step.regime === 'io-wait') return 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300'
  if (step.regime === 'hybrid-offload' || step.modelSwapped) {
    return 'border-amber-500/40 bg-amber-500/10 text-amber-300'
  }
  if (step.regime === 'cpu-only') return 'border-orange-500/40 bg-orange-500/10 text-orange-300'
  return 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
}

function roleGlyph(role: SimulatedWorkflowStep['role']): string {
  switch (role) {
    case 'router':
      return '⑂'
    case 'retrieval':
      return '⌕'
    case 'critic':
      return '◈'
    case 'synthesis':
      return '✦'
    case 'input':
      return '◎'
    default:
      return '▸'
  }
}

function formatSec(val: number): string {
  return val >= 10 ? `${val.toFixed(1)}s` : `${val.toFixed(2)}s`
}

function connectorStroke(stepIdx: number, step: SimulatedWorkflowStep): string {
  if (isActivelyRunning.value && activeStepIdx.value === stepIdx) return '#34d399'
  if (step.modelSwapped) return '#f59e0b'
  return accent.value.trace
}
</script>

<template>
  <div class="flex flex-1 flex-col divide-y divide-slate-800/80 bg-slate-950/35">
    <!-- Toolbar sintetica del workflow -->
    <div class="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
      <div class="flex flex-wrap items-center gap-2 text-xs">
        <span class="rounded border px-2 py-0.5 font-medium" :class="accent.pill">
          {{ simulation.workflowName }}
        </span>
        <span class="text-slate-300">
          Totale <strong class="text-white">{{ formatSec(simulation.totalWallSec) }}</strong>
        </span>
        <span class="text-slate-500">·</span>
        <span class="text-slate-400">{{ simulation.totalWh }} Wh</span>
        <span class="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
          Replay {{ replaySpeed }}×
        </span>
        <span
          v-if="isActivelyRunning"
          class="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300"
        >
          <span class="h-1.5 w-1.5 animate-ping rounded-full bg-emerald-400" />
          Step {{ activeStepIdx + 1 }}/{{ simulation.steps.length }}
        </span>
        <span
          v-else-if="isCompleted"
          class="inline-flex items-center gap-1 rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-300"
        >
          Completato {{ simulation.steps.length }}/{{ simulation.steps.length }}
        </span>
        <span
          v-if="simulation.swapCount > 0"
          class="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300"
        >
          {{ simulation.swapCount }} swap
        </span>
        <span
          v-if="simulation.anyOomRisk"
          class="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] text-rose-300"
        >
          VRAM/Pool OOM
        </span>
      </div>

      <div class="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900/90 p-0.5 text-[11px]">
        <button
          type="button"
          class="rounded-md border px-2 py-0.5 transition"
          :class="viewMode === 'diagram' ? accent.tabActive : 'border-transparent text-slate-400 hover:text-slate-200'"
          @click="viewMode = 'diagram'"
        >
          Circuito
        </button>
        <button
          type="button"
          class="rounded-md border px-2 py-0.5 transition"
          :class="viewMode === 'split' ? accent.tabActive : 'border-transparent text-slate-400 hover:text-slate-200'"
          @click="viewMode = 'split'"
        >
          Entrambi
        </button>
        <button
          type="button"
          class="rounded-md border px-2 py-0.5 transition"
          :class="viewMode === 'output' ? accent.tabActive : 'border-transparent text-slate-400 hover:text-slate-200'"
          @click="viewMode = 'output'"
        >
          Output
        </button>
      </div>
    </div>

    <!-- Vista A -> B compatta per Chat semplice -->
    <div v-if="viewMode !== 'output' && isChatMode" class="px-4 py-3">
      <div class="relative flex items-center justify-between gap-2 rounded-xl border border-slate-800/90 bg-[radial-gradient(circle_at_top,rgba(15,23,42,0.9),rgba(2,6,23,0.95))] p-3">
        <div class="min-w-0 flex-1 rounded-lg border border-slate-700/80 bg-slate-900/90 p-2.5">
          <div class="flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-400">
            <span>A · Prefill</span>
            <span class="font-mono text-slate-300">{{ simulation.steps[0]?.totalPromptTokens ?? 0 }} tok</span>
          </div>
          <div class="mt-1 font-mono text-sm font-semibold text-white">
            {{ formatSec(simulation.steps[0]?.prefillSec ?? 0) }}
          </div>
        </div>

        <svg class="h-6 w-12 shrink-0 overflow-visible" viewBox="0 0 48 24" aria-hidden="true">
          <line
            x1="0"
            y1="12"
            x2="42"
            y2="12"
            :stroke="accent.trace"
            stroke-width="2"
            stroke-dasharray="4 3"
            class="flow-dash"
            :class="{ 'is-active': isActivelyRunning }"
          />
          <polygon points="40,7 48,12 40,17" :fill="accent.trace" />
          <circle v-if="isActivelyRunning" cx="8" cy="12" r="3" fill="#34d399">
            <animate attributeName="cx" values="4;40;4" dur="1.4s" repeatCount="indefinite" />
          </circle>
        </svg>

        <div
          class="min-w-0 flex-1 rounded-lg border p-2.5"
          :class="[regimeClasses(simulation.steps[0]), isActivelyRunning ? accent.handoff : '']"
        >
          <div class="flex items-center justify-between text-[10px] uppercase tracking-wider opacity-85">
            <span>B · Decode</span>
            <span class="font-mono">{{ simulation.steps[0]?.tps ?? 0 }} t/s</span>
          </div>
          <div class="mt-1 font-mono text-sm font-semibold text-white">
            {{ formatSec(simulation.steps[0]?.decodeSec ?? 0) }}
          </div>
        </div>
      </div>
    </div>

    <!-- Circuito a step: 2x2 raccordato per 4 step, fila compatta per 2-3 step -->
    <div v-else-if="viewMode !== 'output'" class="space-y-2.5 px-3 py-3">
      <div
        class="rounded-xl border border-slate-800/90 bg-[linear-gradient(to_right,rgba(15,23,42,0.55)_1px,transparent_1px),linear-gradient(to_bottom,rgba(15,23,42,0.55)_1px,transparent_1px)] bg-[size:16px_16px] bg-slate-950/90 px-3 py-3"
      >
        <!-- Layout 2x2 raccordato (4 step) -->
        <div v-if="is2x2Mode" class="space-y-1">
          <!-- Riga 1: Step 0 -> Step 1 -->
          <div class="grid grid-cols-[minmax(0,1fr)_3.25rem_minmax(0,1fr)] items-center">
            <button
              v-for="(step, rIdx) in topRowSteps"
              :key="step.id"
              type="button"
              class="group relative flex w-full flex-col justify-between rounded-xl border bg-slate-900/95 p-2 text-left transition"
              :class="[
                isActivelyRunning && activeStepIdx === rIdx
                  ? accent.handoff
                  : selectedStep?.id === step.id
                    ? accent.ring
                    : 'border-slate-700/80 hover:border-slate-500',
                !step.fitsInMemory ? 'border-rose-500/70' : '',
                rIdx === 1 ? 'col-start-3' : 'col-start-1'
              ]"
              @click="selectedStepId = step.id"
            >
              <div class="flex items-start justify-between gap-1">
                <div class="flex min-w-0 items-center gap-1">
                  <span class="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded bg-slate-800 font-mono text-[10px] text-slate-200">
                    {{ roleGlyph(step.role) }}
                  </span>
                  <span class="truncate text-[11px] font-semibold text-white">{{ step.label }}</span>
                </div>
                <span
                  v-if="isActivelyRunning && activeStepIdx === rIdx"
                  class="shrink-0 rounded bg-emerald-500/20 px-1 py-0.5 text-[8px] font-semibold uppercase text-emerald-300"
                >
                  Live
                </span>
                <span
                  v-else-if="step.id === simulation.bottleneckStepId"
                  class="shrink-0 rounded bg-rose-500/20 px-1 py-0.5 text-[8px] font-semibold uppercase text-rose-300"
                >
                  Max
                </span>
              </div>

              <div class="mt-1.5 flex items-center justify-between gap-1">
                <span class="truncate rounded border px-1 py-0.5 text-[9px] font-medium" :class="regimeClasses(step)">
                  {{ step.regime }}
                </span>
                <span class="shrink-0 font-mono text-[11px] font-semibold text-slate-100">
                  {{ formatSec(step.totalSec) }}
                </span>
              </div>

              <div class="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  class="h-full rounded-full transition-all"
                  :class="step.id === simulation.bottleneckStepId ? 'bg-rose-400' : accent.bar"
                  :style="{ width: `${stepPercent(step)}%` }"
                />
              </div>

              <div class="mt-1 flex items-center justify-between font-mono text-[9px] text-slate-400">
                <span>{{ step.iterations > 1 ? `×${step.iterations}` : '1×' }}</span>
                <span>{{ step.requiredMemoryGb }} GB</span>
              </div>
            </button>

            <!-- Connettore orizzontale 0 -> 1 -->
            <div class="col-start-2 flex flex-col items-center justify-center">
              <span
                v-if="topRowSteps[1]?.transitionLabel"
                class="mb-0.5 whitespace-nowrap rounded px-1 py-0.5 font-mono text-[8px] leading-none"
                :class="
                  isActivelyRunning && activeStepIdx === 1
                    ? 'bg-emerald-500/25 text-emerald-200'
                    : topRowSteps[1]?.modelSwapped
                      ? 'bg-amber-500/20 text-amber-300'
                      : 'bg-slate-800/90 text-slate-300'
                "
              >
                {{ topRowSteps[1].transitionLabel }}
              </span>
              <svg class="h-4 w-full overflow-visible" viewBox="0 0 52 16" aria-hidden="true">
                <line
                  x1="0"
                  y1="8"
                  x2="45"
                  y2="8"
                  :stroke="connectorStroke(1, topRowSteps[1])"
                  stroke-width="2"
                  :stroke-dasharray="topRowSteps[1]?.modelSwapped || isActivelyRunning ? '3 3' : undefined"
                  class="flow-dash"
                  :class="{ 'is-active': isActivelyRunning && activeStepIdx === 1 }"
                />
                <polygon points="44,4 52,8 44,12" :fill="connectorStroke(1, topRowSteps[1])" />
                <circle v-if="isActivelyRunning && activeStepIdx === 1" cx="4" cy="8" r="2.6" fill="#ecfdf5">
                  <animate attributeName="cx" values="2;44" dur="0.75s" repeatCount="indefinite" />
                </circle>
              </svg>
            </div>
          </div>

          <!-- Raccordo verticale 1 -> 2 sul lato destro -->
          <div class="grid grid-cols-[minmax(0,1fr)_3.25rem_minmax(0,1fr)] items-center">
            <div class="col-start-3 flex items-center justify-center gap-1.5 py-0.5">
              <svg class="h-6 w-6 overflow-visible" viewBox="0 0 24 24" aria-hidden="true">
                <line
                  x1="12"
                  y1="0"
                  x2="12"
                  y2="18"
                  :stroke="bridgeStep ? connectorStroke(2, bridgeStep) : accent.trace"
                  stroke-width="2"
                  stroke-dasharray="3 3"
                  class="flow-dash"
                  :class="{ 'is-active': isActivelyRunning && activeStepIdx === 2 }"
                />
                <polygon
                  points="8,17 12,23 16,17"
                  :fill="bridgeStep ? connectorStroke(2, bridgeStep) : accent.trace"
                />
              </svg>
              <span
                v-if="bridgeStep?.transitionLabel"
                class="rounded px-1 py-0.5 font-mono text-[8px] leading-none"
                :class="
                  isActivelyRunning && activeStepIdx === 2
                    ? 'bg-emerald-500/25 text-emerald-200'
                    : 'bg-slate-800/90 text-slate-300'
                "
              >
                {{ bridgeStep.transitionLabel }}
              </span>
            </div>
          </div>

          <!-- Riga 2: Step 2 -> Step 3 -->
          <div class="grid grid-cols-[minmax(0,1fr)_3.25rem_minmax(0,1fr)] items-center">
            <button
              v-for="(step, bIdx) in bottomRowSteps"
              :key="step.id"
              type="button"
              class="group relative flex w-full flex-col justify-between rounded-xl border bg-slate-900/95 p-2 text-left transition"
              :class="[
                isActivelyRunning && activeStepIdx === bIdx + 2
                  ? accent.handoff
                  : selectedStep?.id === step.id
                    ? accent.ring
                    : 'border-slate-700/80 hover:border-slate-500',
                !step.fitsInMemory ? 'border-rose-500/70' : '',
                bIdx === 1 ? 'col-start-3' : 'col-start-1'
              ]"
              @click="selectedStepId = step.id"
            >
              <div class="flex items-start justify-between gap-1">
                <div class="flex min-w-0 items-center gap-1">
                  <span class="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded bg-slate-800 font-mono text-[10px] text-slate-200">
                    {{ roleGlyph(step.role) }}
                  </span>
                  <span class="truncate text-[11px] font-semibold text-white">{{ step.label }}</span>
                </div>
                <span
                  v-if="isActivelyRunning && activeStepIdx === bIdx + 2"
                  class="shrink-0 rounded bg-emerald-500/20 px-1 py-0.5 text-[8px] font-semibold uppercase text-emerald-300"
                >
                  Live
                </span>
                <span
                  v-else-if="step.id === simulation.bottleneckStepId"
                  class="shrink-0 rounded bg-rose-500/20 px-1 py-0.5 text-[8px] font-semibold uppercase text-rose-300"
                >
                  Max
                </span>
              </div>

              <div class="mt-1.5 flex items-center justify-between gap-1">
                <span class="truncate rounded border px-1 py-0.5 text-[9px] font-medium" :class="regimeClasses(step)">
                  {{ step.regime }}
                </span>
                <span class="shrink-0 font-mono text-[11px] font-semibold text-slate-100">
                  {{ formatSec(step.totalSec) }}
                </span>
              </div>

              <div class="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  class="h-full rounded-full transition-all"
                  :class="step.id === simulation.bottleneckStepId ? 'bg-rose-400' : accent.bar"
                  :style="{ width: `${stepPercent(step)}%` }"
                />
              </div>

              <div class="mt-1 flex items-center justify-between font-mono text-[9px] text-slate-400">
                <span>{{ step.iterations > 1 ? `×${step.iterations}` : '1×' }}</span>
                <span>{{ step.requiredMemoryGb }} GB</span>
              </div>
            </button>

            <!-- Connettore orizzontale 2 -> 3 -->
            <div class="col-start-2 flex flex-col items-center justify-center">
              <span
                v-if="bottomRowSteps[1]?.transitionLabel"
                class="mb-0.5 whitespace-nowrap rounded px-1 py-0.5 font-mono text-[8px] leading-none"
                :class="
                  isActivelyRunning && activeStepIdx === 3
                    ? 'bg-emerald-500/25 text-emerald-200'
                    : bottomRowSteps[1]?.modelSwapped
                      ? 'bg-amber-500/20 text-amber-300'
                      : 'bg-slate-800/90 text-slate-300'
                "
              >
                {{ bottomRowSteps[1].transitionLabel }}
              </span>
              <svg class="h-4 w-full overflow-visible" viewBox="0 0 52 16" aria-hidden="true">
                <line
                  x1="0"
                  y1="8"
                  x2="45"
                  y2="8"
                  :stroke="connectorStroke(3, bottomRowSteps[1])"
                  stroke-width="2"
                  :stroke-dasharray="bottomRowSteps[1]?.modelSwapped || isActivelyRunning ? '3 3' : undefined"
                  class="flow-dash"
                  :class="{ 'is-active': isActivelyRunning && activeStepIdx === 3 }"
                />
                <polygon points="44,4 52,8 44,12" :fill="connectorStroke(3, bottomRowSteps[1])" />
                <circle v-if="isActivelyRunning && activeStepIdx === 3" cx="4" cy="8" r="2.6" fill="#ecfdf5">
                  <animate attributeName="cx" values="2;44" dur="0.75s" repeatCount="indefinite" />
                </circle>
              </svg>
            </div>
          </div>
        </div>

        <!-- Fallback orizzontale compatto per 2-3 step -->
        <div v-else class="flex items-stretch justify-between gap-0">
          <template v-for="(step, idx) in simulation.steps" :key="step.id">
            <div v-if="idx > 0" class="flex w-8 shrink-0 flex-col items-center justify-center sm:w-10">
              <span
                v-if="step.transitionLabel"
                class="mb-0.5 whitespace-nowrap rounded bg-slate-800/90 px-1 py-0.5 font-mono text-[8px] leading-none text-slate-300"
              >
                {{ step.transitionLabel }}
              </span>
              <svg class="h-4 w-full overflow-visible" viewBox="0 0 40 16" aria-hidden="true">
                <line
                  x1="0"
                  y1="8"
                  x2="34"
                  y2="8"
                  :stroke="connectorStroke(idx, step)"
                  stroke-width="2"
                  stroke-dasharray="3 3"
                  class="flow-dash"
                  :class="{ 'is-active': isActivelyRunning && activeStepIdx === idx }"
                />
                <polygon points="33,4 40,8 33,12" :fill="connectorStroke(idx, step)" />
              </svg>
            </div>

            <button
              type="button"
              class="group relative flex min-w-0 flex-1 flex-col justify-between rounded-xl border bg-slate-900/95 p-2 text-left transition"
              :class="[
                isActivelyRunning && activeStepIdx === idx
                  ? accent.handoff
                  : selectedStep?.id === step.id
                    ? accent.ring
                    : 'border-slate-700/80 hover:border-slate-500',
                !step.fitsInMemory ? 'border-rose-500/70' : ''
              ]"
              @click="selectedStepId = step.id"
            >
              <div class="flex items-start justify-between gap-1">
                <span class="truncate text-[11px] font-semibold text-white">{{ step.label }}</span>
                <span class="shrink-0 font-mono text-[10px] text-slate-200">{{ formatSec(step.totalSec) }}</span>
              </div>
              <div class="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  class="h-full rounded-full"
                  :class="step.id === simulation.bottleneckStepId ? 'bg-rose-400' : accent.bar"
                  :style="{ width: `${stepPercent(step)}%` }"
                />
              </div>
            </button>
          </template>
        </div>
      </div>

      <!-- Inspector compatto del nodo selezionato -->
      <div
        v-if="selectedStep"
        class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2 text-[11px]"
      >
        <div class="min-w-0 space-y-0.5">
          <div class="font-medium text-slate-200">
            {{ selectedStep.label }}
            <span class="ml-1 font-normal text-slate-400">({{ selectedStep.modelName }})</span>
          </div>
          <p v-if="selectedStep.note" class="text-slate-400">{{ selectedStep.note }}</p>
        </div>
        <div class="flex flex-wrap items-center gap-2.5 font-mono text-slate-300">
          <span>prefill {{ formatSec(selectedStep.prefillSec) }}</span>
          <span>decode {{ formatSec(selectedStep.decodeSec) }}</span>
          <span v-if="selectedStep.swapSec > 0" class="text-amber-300">swap {{ formatSec(selectedStep.swapSec) }}</span>
          <span v-if="selectedStep.externalSec > 0" class="text-cyan-300">I/O {{ formatSec(selectedStep.externalSec) }}</span>
          <span>{{ selectedStep.wh }} Wh</span>
        </div>
      </div>
    </div>

    <!-- Streaming testuale -->
    <pre
      v-if="viewMode !== 'diagram'"
      class="min-h-[190px] flex-1 overflow-auto whitespace-pre-wrap p-4 font-mono text-xs leading-relaxed text-slate-200"
    >{{ streamOutput || streamPlaceholder }}</pre>
  </div>
</template>

<style scoped>
.flow-dash.is-active {
  animation: dashFlow 0.8s linear infinite;
}

@keyframes dashFlow {
  to {
    stroke-dashoffset: -12;
  }
}
</style>