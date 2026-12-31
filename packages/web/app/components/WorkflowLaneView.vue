<script setup lang="ts">
import type { SimulatedWorkflowStep, WorkflowSimulationResult } from '~/utils/workflowSim'

const props = withDefaults(
  defineProps<{
    lane: 'a' | 'b'
    simulation: WorkflowSimulationResult
    streamOutput: string
    streamPlaceholder?: string
    deferOutputUntilLastStep?: boolean
    outputLockedMessage?: string
    isRunning?: boolean
    loopPlayback?: boolean
    visualMaxSec?: number
    replaySpeed?: number
    runId?: number
  }>(),
  {
    streamPlaceholder: 'Premi "Avvia A/B" per simulare...',
    deferOutputUntilLastStep: undefined,
    outputLockedMessage: 'In attesa del completamento dell’ultimo step del circuito...',
    isRunning: false,
    loopPlayback: false,
    visualMaxSec: undefined,
    replaySpeed: 10,
    runId: 0
  }
)

const emit = defineEmits<{
  (e: 'step-change', payload: { lane: 'a' | 'b'; index: number; step: SimulatedWorkflowStep; isLast: boolean }): void
  (e: 'last-step-reached', payload: { lane: 'a' | 'b'; index: number; step: SimulatedWorkflowStep }): void
  (e: 'completed', payload: { lane: 'a' | 'b'; totalSteps: number }): void
  (e: 'reset', payload: { lane: 'a' | 'b'; reason: 'stop' | 'steps-change' }): void
}>()

interface AgentSlotNode {
  slotId: string
  slotIndex: number
  agentNumber: number
  label: string
  roleLabel: string
  sourceStepIndex: number
  sourceStep: SimulatedWorkflowStep
  displaySec: number
  displayWh: number
  isShard: boolean
  isBottleneck: boolean
}

function computeSlotDurationMs(node: AgentSlotNode): number {
  const speed = Math.max(1, Number.isFinite(props.replaySpeed) ? props.replaySpeed : 10)
  const rawMs = ((node.displaySec || 0.25) / speed) * 1000
  return Math.max(220, Math.round(rawMs))
}

type ViewMode = 'diagram' | 'output' | 'split'

const viewMode = ref<ViewMode>('split')
const selectedSlotId = ref<string | null>(null)
const activeSlotIdx = ref<number>(0)
const isCompleted = ref<boolean>(false)
const hasReachedLastStep = ref<boolean>(false)

let replayTimer: ReturnType<typeof setTimeout> | null = null
let runToken = 0
let lastEmittedLastStepKey = ''
let lastEmittedCompletedKey = ''

function clearReplayTimer() {
  if (replayTimer) {
    clearTimeout(replayTimer)
    replayTimer = null
  }
}

const isChatMode = computed(
  () => props.simulation.kind === 'chat' || props.simulation.steps.length <= 1
)

const chatStep = computed<SimulatedWorkflowStep | null>(() => props.simulation.steps[0] ?? null)

const agentNodes = computed<AgentSlotNode[]>(() => {
  const steps = props.simulation.steps
  if (!steps.length) return []

  const requested = Math.round(props.simulation.effectiveAgentCount || steps.length)
  const targetCount = Math.max(1, Math.min(12, requested))

  if (targetCount === steps.length || targetCount === 1) {
    const list = targetCount === 1 ? [steps[steps.length - 1]] : steps
    return list.map((step, idx) => ({
      slotId: `${step.id}-${idx}`,
      slotIndex: idx,
      agentNumber: idx + 1,
      label: step.label,
      roleLabel: step.role,
      sourceStepIndex: targetCount === 1 ? steps.length - 1 : idx,
      sourceStep: step,
      displaySec: step.totalSec,
      displayWh: step.wh,
      isShard: step.agentShare > 1,
      isBottleneck: step.id === props.simulation.bottleneckStepId
    }))
  }

  if (targetCount < steps.length) {
    if (targetCount === 2) {
      const first = steps[0]
      const last = steps[steps.length - 1]
      const picked = [
        { step: first, idx: 0, label: first.label },
        { step: last, idx: steps.length - 1, label: last.label }
      ]
      return picked.map((entry, idx) => ({
        slotId: `${entry.step.id}-min-${idx}`,
        slotIndex: idx,
        agentNumber: idx + 1,
        label: entry.label,
        roleLabel: entry.step.role,
        sourceStepIndex: entry.idx,
        sourceStep: entry.step,
        displaySec: entry.step.totalSec,
        displayWh: entry.step.wh,
        isShard: false,
        isBottleneck: entry.step.id === props.simulation.bottleneckStepId
      }))
    }

    const head = steps[0]
    const tail = steps[steps.length - 1]
    const middleSteps = steps.slice(1, -1)
    const middleSlotsNeeded = targetCount - 2

    const compressedMiddle = Array.from({ length: middleSlotsNeeded }, (_, i) => {
      const sliceStart = Math.floor((i * middleSteps.length) / middleSlotsNeeded)
      const sliceEnd = Math.max(
        sliceStart + 1,
        Math.floor(((i + 1) * middleSteps.length) / middleSlotsNeeded)
      )
      const chunk = middleSteps.slice(sliceStart, sliceEnd)
      const primary = chunk[0] ?? tail
      const sourceStepIndex = Math.max(1, steps.findIndex(s => s.id === primary.id))
      const sumSec = chunk.reduce((acc, s) => acc + s.totalSec, 0)
      const sumWh = chunk.reduce((acc, s) => acc + s.wh, 0)
      const label =
        chunk.length > 1 ? chunk.map(s => s.label.split(' ')[0]).join('+') : primary.label

      return {
        step: primary,
        idx: sourceStepIndex,
        label,
        displaySec: Number((sumSec || primary.totalSec).toFixed(2)),
        displayWh: Number((sumWh || primary.wh).toFixed(3)),
        isShard: chunk.length > 1
      }
    })

    const combined = [
      {
        step: head,
        idx: 0,
        label: head.label,
        displaySec: head.totalSec,
        displayWh: head.wh,
        isShard: false
      },
      ...compressedMiddle,
      {
        step: tail,
        idx: steps.length - 1,
        label: tail.label,
        displaySec: tail.totalSec,
        displayWh: tail.wh,
        isShard: false
      }
    ]

    return combined.map((entry, idx) => ({
      slotId: `${entry.step.id}-cmp-${idx}`,
      slotIndex: idx,
      agentNumber: idx + 1,
      label: entry.label,
      roleLabel: entry.step.role,
      sourceStepIndex: entry.idx,
      sourceStep: entry.step,
      displaySec: entry.displaySec,
      displayWh: entry.displayWh,
      isShard: entry.isShard,
      isBottleneck: entry.step.id === props.simulation.bottleneckStepId
    }))
  }

  const firstStep = steps[0]
  const lastStep = steps[steps.length - 1]
  const hasDistinctHead = steps.length >= 3 && firstStep.role === 'router'
  const hasDistinctTail = steps.length >= 2 && lastStep.role === 'synthesis'

  const middlePool = steps.filter((_, idx) => {
    if (hasDistinctHead && idx === 0) return false
    if (hasDistinctTail && idx === steps.length - 1) return false
    return true
  })
  const pool = middlePool.length ? middlePool : steps

  const poolUsageCounts = new Map<string, number>()
  const slots: Array<{
    sourceStepIndex: number
    sourceStep: SimulatedWorkflowStep
    label: string
    isShard: boolean
  }> = []

  if (hasDistinctHead) {
    slots.push({
      sourceStepIndex: 0,
      sourceStep: firstStep,
      label: firstStep.label,
      isShard: false
    })
  }

  const middleSlotsNeeded = Math.max(
    1,
    targetCount - (hasDistinctHead ? 1 : 0) - (hasDistinctTail ? 1 : 0)
  )

  for (let i = 0; i < middleSlotsNeeded; i++) {
    const step = pool[i % pool.length]
    const sourceStepIndex = Math.max(0, steps.findIndex(s => s.id === step.id))
    const nextCount = (poolUsageCounts.get(step.id) ?? 0) + 1
    poolUsageCounts.set(step.id, nextCount)
    const isShard = nextCount > 1 || step.agentShare > 1

    slots.push({
      sourceStepIndex,
      sourceStep: step,
      label: nextCount > 1 ? `${step.label} #${nextCount}` : step.label,
      isShard
    })
  }

  if (hasDistinctTail) {
    const lastIdx = steps.length - 1
    slots.push({
      sourceStepIndex: lastIdx,
      sourceStep: lastStep,
      label: lastStep.label,
      isShard: false
    })
  }

  const groupCounts = new Map<number, number>()
  for (const s of slots) {
    groupCounts.set(s.sourceStepIndex, (groupCounts.get(s.sourceStepIndex) ?? 0) + 1)
  }

  return slots.map((s, idx) => {
    const denom = Math.max(1, groupCounts.get(s.sourceStepIndex) ?? 1)
    const displaySec = Number((s.sourceStep.totalSec / denom).toFixed(2))
    const displayWh = Number((s.sourceStep.wh / denom).toFixed(3))

    return {
      slotId: `${s.sourceStep.id}-slot-${idx}`,
      slotIndex: idx,
      agentNumber: idx + 1,
      label: s.label,
      roleLabel: s.sourceStep.role,
      sourceStepIndex: s.sourceStepIndex,
      sourceStep: s.sourceStep,
      displaySec,
      displayWh,
      isShard: s.isShard,
      isBottleneck: s.sourceStep.id === props.simulation.bottleneckStepId
    }
  })
})

const gridColsClass = computed(() => {
  const count = agentNodes.value.length
  if (count <= 2) return 'grid-cols-1 sm:grid-cols-2'
  if (count === 4) return 'grid-cols-2'
  return 'grid-cols-2 sm:grid-cols-3'
})

function emitSlotEvents(index: number, token: number) {
  const nodes = agentNodes.value
  const node = nodes[index]
  if (!node) return

  const isLast = index >= nodes.length - 1
  emit('step-change', {
    lane: props.lane,
    index,
    step: node.sourceStep,
    isLast
  })

  if (isLast) {
    hasReachedLastStep.value = true
    const key = `${token}:${props.runId}:${index}:${node.slotId}`
    if (key !== lastEmittedLastStepKey) {
      lastEmittedLastStepKey = key
      emit('last-step-reached', {
        lane: props.lane,
        index,
        step: node.sourceStep
      })
    }
  }
}

function scheduleNextSlot(token: number) {
  clearReplayTimer()
  const nodes = agentNodes.value
  if (!props.isRunning || isCompleted.value || !nodes.length) return

  const safeIdx = Math.min(activeSlotIdx.value, nodes.length - 1)
  const current = nodes[safeIdx] ?? nodes[0]
  const durationMs = computeSlotDurationMs(current)

  replayTimer = setTimeout(() => {
    if (token !== runToken || !props.isRunning) return

    const latestNodes = agentNodes.value
    if (!latestNodes.length) return

    const isLast = safeIdx >= latestNodes.length - 1
    if (isLast && !props.loopPlayback) {
      isCompleted.value = true
      hasReachedLastStep.value = true
      clearReplayTimer()
      const doneKey = `${token}:${props.runId}:${latestNodes.length}`
      if (doneKey !== lastEmittedCompletedKey) {
        lastEmittedCompletedKey = doneKey
        emit('completed', { lane: props.lane, totalSteps: latestNodes.length })
      }
      return
    }

    const nextIdx = (safeIdx + 1) % latestNodes.length
    activeSlotIdx.value = nextIdx
    selectedSlotId.value = latestNodes[nextIdx]?.slotId ?? selectedSlotId.value
    emitSlotEvents(nextIdx, token)
    scheduleNextSlot(token)
  }, durationMs)
}

watch(
  [() => props.isRunning, () => props.runId],
  ([running], prev) => {
    const wasRunning = Boolean(prev?.[0])
    runToken += 1
    const currentToken = runToken
    clearReplayTimer()

    if (running) {
      isCompleted.value = false
      hasReachedLastStep.value = false
      lastEmittedLastStepKey = ''
      lastEmittedCompletedKey = ''
      activeSlotIdx.value = 0

      const nodes = agentNodes.value
      const firstId = nodes[0]?.slotId
      if (firstId) selectedSlotId.value = firstId

      if (nodes.length === 1 && !props.loopPlayback) {
        hasReachedLastStep.value = true
      }
      if (nodes.length > 0) {
        emitSlotEvents(0, currentToken)
      }
      scheduleNextSlot(currentToken)
    } else {
      isCompleted.value = false
      if (wasRunning) {
        emit('reset', { lane: props.lane, reason: 'stop' })
      }
    }
  },
  { immediate: true }
)

watch(
  () => props.replaySpeed,
  () => {
    if (!props.isRunning || isCompleted.value || !agentNodes.value.length) return
    scheduleNextSlot(runToken)
  }
)

watch(
  agentNodes,
  (nodes, oldNodes) => {
    if (!oldNodes) return
    const wasRunning = props.isRunning
    runToken += 1
    const currentToken = runToken
    clearReplayTimer()
    activeSlotIdx.value = 0
    isCompleted.value = false
    hasReachedLastStep.value = false
    lastEmittedLastStepKey = ''
    lastEmittedCompletedKey = ''

    if (!nodes.length) {
      selectedSlotId.value = null
      return
    }

    if (!selectedSlotId.value || !nodes.some(n => n.slotId === selectedSlotId.value)) {
      const bottleneckNode = nodes.find(n => n.isBottleneck) ?? nodes[0]
      selectedSlotId.value = bottleneckNode.slotId
    }

    if (wasRunning) {
      emit('reset', { lane: props.lane, reason: 'steps-change' })
      emitSlotEvents(0, currentToken)
      scheduleNextSlot(currentToken)
    }
  }
)

onUnmounted(() => {
  runToken += 1
  clearReplayTimer()
})

const isActivelyRunning = computed(() => Boolean(props.isRunning && !isCompleted.value))

const effectiveDeferOutput = computed(() => {
  if (isChatMode.value) return false
  if (typeof props.deferOutputUntilLastStep === 'boolean') {
    return props.deferOutputUntilLastStep
  }
  return Boolean(props.simulation.deferOutputUntilLastStep)
})

const isOutputUnlocked = computed(() => {
  if (!effectiveDeferOutput.value) return true
  if (isCompleted.value) return true
  if (props.isRunning && hasReachedLastStep.value) return true
  return false
})

const lockedText = computed(
  () => props.outputLockedMessage || 'In attesa del completamento dell’ultimo step del circuito...'
)

const outputDisplayText = computed(() => {
  if (effectiveDeferOutput.value && !isOutputUnlocked.value) {
    if (props.isRunning) {
      const currentNode = agentNodes.value[activeSlotIdx.value]
      const stepLabel = currentNode ? ` · ${currentNode.label}` : ''
      const etaLabel =
        props.simulation.lastStepStartSec > 0
          ? ` (ultimo step ~${formatDuration(props.simulation.lastStepStartSec)})`
          : ''
      return `${lockedText.value}${stepLabel}${etaLabel}`
    }
    return props.streamPlaceholder
  }
  return props.streamOutput || props.streamPlaceholder
})

const selectedNode = computed<AgentSlotNode | null>(() => {
  const nodes = agentNodes.value
  if (!nodes.length) return null
  if (!selectedSlotId.value) return nodes[0]
  return nodes.find(n => n.slotId === selectedSlotId.value) ?? nodes[0]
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

function nodePercent(node: AgentSlotNode): number {
  const refTotal =
    typeof props.visualMaxSec === 'number' && Number.isFinite(props.visualMaxSec) && props.visualMaxSec > 0
      ? Math.max(props.simulation.totalWallSec, props.visualMaxSec)
      : props.simulation.totalWallSec
  const total = Math.max(refTotal, 0.01)
  return Math.max(8, Math.min(100, Math.round((node.displaySec / total) * 100)))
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

function formatDuration(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, totalSeconds) : 0
  if (safe < 60) {
    return safe >= 10 ? `${safe.toFixed(1)}s` : `${safe.toFixed(2)}s`
  }

  const rounded = Math.round(safe)
  const hours = Math.floor(rounded / 3600)
  const minutes = Math.floor((rounded % 3600) / 60)
  const seconds = rounded % 60

  const mm = hours > 0 ? String(minutes).padStart(2, '0') : String(minutes)
  const ss = String(seconds).padStart(2, '0')

  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`
}

function durationLabel(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, totalSeconds) : 0
  if (safe < 60) return 'Time'
  return safe >= 3600 ? 'Time (h:m:s)' : 'Time (m:s)'
}

function formatCtxK(tokens: number): string {
  if (!tokens || tokens <= 0) return '0K'
  return `${Math.round(tokens / 1024)}K`
}
</script>

<template>
  <div class="flex flex-1 flex-col divide-y divide-slate-800/80 bg-slate-950/35">
    <div class="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
      <div class="flex flex-wrap items-center gap-2 text-xs">
        <span class="rounded border px-2 py-0.5 font-medium" :class="accent.pill">
          {{ simulation.workflowName }}
        </span>
        <span class="rounded bg-slate-800/90 px-1.5 py-0.5 font-mono text-[10px] text-slate-200">
          {{ agentNodes.length }} {{ agentNodes.length === 1 ? 'riquadro' : 'agenti' }}
        </span>
        <span
          class="text-slate-300"
          :title="`Durata macchina stimata per l’intero workflow: ${formatDuration(simulation.totalWallSec)}`"
        >
          {{ durationLabel(simulation.totalWallSec) }}
          <strong class="font-mono text-white">{{ formatDuration(simulation.totalWallSec) }}</strong>
        </span>
        <span class="text-slate-500">·</span>
        <span
          class="text-slate-400"
          :title="`Energia stimata alla presa per il workflow (potenza alla presa × durata · Replay ${replaySpeed}×)`"
        >
          {{ simulation.totalWh }} Wh
        </span>
        <span class="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
          Replay {{ replaySpeed }}×
        </span>
        <span
          v-if="isActivelyRunning"
          class="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300"
        >
          <span class="h-1.5 w-1.5 animate-ping rounded-full bg-emerald-400" />
          Agente {{ activeSlotIdx + 1 }}/{{ agentNodes.length }}
        </span>
        <span
          v-else-if="isCompleted"
          class="inline-flex items-center gap-1 rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-300"
        >
          Completato {{ agentNodes.length }}/{{ agentNodes.length }}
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

    <div v-if="viewMode !== 'output' && isChatMode && chatStep" class="px-4 py-3">
      <div class="relative flex items-center justify-between gap-2 rounded-xl border border-slate-800/90 bg-[radial-gradient(circle_at_top,rgba(15,23,42,0.9),rgba(2,6,23,0.95))] p-3">
        <div class="min-w-0 flex-1 rounded-lg border border-slate-700/80 bg-slate-900/90 p-2.5">
          <div class="flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-400">
            <span>A · Prefill</span>
            <span class="font-mono text-slate-300">{{ chatStep.totalPromptTokens ?? 0 }} tok</span>
          </div>
          <div class="mt-1 font-mono text-sm font-semibold text-white">
            {{ formatSec(chatStep.prefillSec ?? 0) }}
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
          :class="[regimeClasses(chatStep), isActivelyRunning ? accent.handoff : '']"
        >
          <div class="flex items-center justify-between text-[10px] uppercase tracking-wider opacity-85">
            <span>B · Decode</span>
            <span class="font-mono">{{ chatStep.tps ?? 0 }} t/s</span>
          </div>
          <div class="mt-1 font-mono text-sm font-semibold text-white">
            {{ formatSec(chatStep.decodeSec ?? 0) }}
          </div>
        </div>
      </div>
    </div>

    <div v-else-if="viewMode !== 'output'" class="space-y-2.5 px-3 py-3">
      <div
        class="rounded-xl border border-slate-800/90 bg-[linear-gradient(to_right,rgba(15,23,42,0.55)_1px,transparent_1px),linear-gradient(to_bottom,rgba(15,23,42,0.55)_1px,transparent_1px)] bg-[size:16px_16px] bg-slate-950/90 px-3 py-3"
      >
        <div class="grid gap-2" :class="gridColsClass">
          <template v-for="(node, idx) in agentNodes" :key="node.slotId">
            <div class="relative flex items-center gap-1.5">
              <button
                type="button"
                class="group relative flex min-w-0 flex-1 flex-col justify-between rounded-xl border bg-slate-900/95 p-2 text-left transition"
                :class="[
                  isActivelyRunning && activeSlotIdx === idx
                    ? accent.handoff
                    : selectedNode?.slotId === node.slotId
                      ? accent.ring
                      : 'border-slate-700/80 hover:border-slate-500',
                  !node.sourceStep.fitsInMemory ? 'border-rose-500/70' : ''
                ]"
                @click="selectedSlotId = node.slotId"
              >
                <div class="flex items-start justify-between gap-1">
                  <div class="flex min-w-0 items-center gap-1">
                    <span class="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded bg-slate-800 font-mono text-[9px] text-slate-200">
                      {{ roleGlyph(node.roleLabel) }}
                    </span>
                    <span class="truncate text-[10px] font-semibold text-white">
                      <span class="mr-1 font-mono text-[9px] text-slate-400">A{{ node.agentNumber }}</span>
                      {{ node.label }}
                    </span>
                  </div>
                  <span
                    v-if="isActivelyRunning && activeSlotIdx === idx"
                    class="shrink-0 rounded bg-emerald-500/20 px-1 py-0.5 text-[8px] font-semibold uppercase text-emerald-300"
                  >
                    Live
                  </span>
                  <span
                    v-else-if="node.isBottleneck && idx === 0"
                    class="shrink-0 rounded bg-rose-500/20 px-1 py-0.5 text-[8px] font-semibold uppercase text-rose-300"
                  >
                    Max
                  </span>
                </div>

                <div class="mt-1.5 flex items-center justify-between gap-1">
                  <span class="truncate rounded border px-1 py-0.5 text-[8px] font-medium" :class="regimeClasses(node.sourceStep)">
                    {{ node.sourceStep.regime }}
                  </span>
                  <span class="shrink-0 font-mono text-[10px] font-semibold text-slate-100">
                    {{ formatSec(node.displaySec) }}
                  </span>
                </div>

                <div class="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    class="h-full rounded-full transition-all"
                    :class="node.isBottleneck ? 'bg-rose-400' : accent.bar"
                    :style="{ width: `${nodePercent(node)}%` }"
                  />
                </div>

                <div class="mt-1 flex items-center justify-between font-mono text-[8px] text-slate-400">
                  <span>{{ node.isShard ? 'shard' : 'step' }}</span>
                  <span>{{ node.sourceStep.requiredMemoryGb }} GB</span>
                </div>
              </button>

              <span
                v-if="idx < agentNodes.length - 1"
                class="hidden shrink-0 font-mono text-[10px] sm:inline"
                :class="isActivelyRunning && activeSlotIdx === idx ? 'text-emerald-400' : 'text-slate-600'"
                aria-hidden="true"
              >
                →
              </span>
            </div>
          </template>
        </div>
      </div>

      <div
        v-if="selectedNode"
        class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2 text-[11px]"
      >
        <div class="min-w-0 space-y-0.5">
          <div class="font-medium text-slate-200">
            A{{ selectedNode.agentNumber }} · {{ selectedNode.label }}
            <span class="ml-1 font-normal text-slate-400">({{ selectedNode.sourceStep.modelName }})</span>
          </div>
          <p v-if="selectedNode.sourceStep.note" class="text-slate-400">{{ selectedNode.sourceStep.note }}</p>
        </div>
        <div class="flex flex-wrap items-center gap-2.5 font-mono text-slate-300">
          <span>step ×{{ selectedNode.sourceStep.agentShare }}</span>
          <span>ctx {{ formatCtxK(selectedNode.sourceStep.effectiveContextTokens) }}</span>
          <span>quota {{ formatSec(selectedNode.displaySec) }}</span>
          <span v-if="selectedNode.sourceStep.swapSec > 0" class="text-amber-300">
            swap {{ formatSec(selectedNode.sourceStep.swapSec) }}
          </span>
          <span v-if="selectedNode.sourceStep.externalSec > 0" class="text-cyan-300">
            I/O {{ formatSec(selectedNode.sourceStep.externalSec) }}
          </span>
          <span>{{ selectedNode.displayWh }} Wh</span>
        </div>
      </div>
    </div>

    <pre
      v-if="viewMode !== 'diagram'"
      class="min-h-[190px] flex-1 overflow-auto whitespace-pre-wrap p-4 font-mono text-xs leading-relaxed"
      :class="effectiveDeferOutput && !isOutputUnlocked ? 'italic text-slate-400' : 'text-slate-200'"
    >{{ outputDisplayText }}</pre>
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