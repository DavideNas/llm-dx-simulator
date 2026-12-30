export type WorkflowKind = 'chat' | 'rag' | 'agent'

export type WorkflowStepRole =
  | 'input'
  | 'router'
  | 'retrieval'
  | 'worker'
  | 'critic'
  | 'synthesis'

export interface WorkflowStepPreset {
  id: string
  label: string
  role: WorkflowStepRole
  promptTokens: number
  outputTokens: number
  iterations: number
  externalIoSeconds?: number
  transitionLabel?: string
  note?: string
  scalable?: boolean
  maxParallel?: number
  contextMultiplier?: number
  carryContextRatio?: number
  modelOverrideId?: string
}

export type WorkflowStepDef = WorkflowStepPreset

export interface WorkflowPreset {
  id: string
  name: string
  badge: string
  kind: WorkflowKind
  description: string
  minAgents: number
  maxAgents: number
  defaultAgents: number
  scalable: boolean
  deferOutputUntilLastStep: boolean
  outputLockedMessage?: string
  steps: WorkflowStepPreset[]
}

export const AGENT_COUNT_MIN = 2
export const AGENT_COUNT_MAX = 12

export const WORKFLOW_PRESETS: WorkflowPreset[] = [
  {
    id: 'chat-base',
    name: 'Chat / GenAI base',
    badge: 'Single-turn',
    kind: 'chat',
    description: 'Flusso lineare prefill -> decode senza orchestrazione multi-agente.',
    minAgents: 1,
    maxAgents: 1,
    defaultAgents: 1,
    scalable: false,
    deferOutputUntilLastStep: false,
    steps: [
      {
        id: 'chat-turn',
        label: 'Risposta diretta',
        role: 'synthesis',
        promptTokens: 512,
        outputTokens: 384,
        iterations: 1,
        scalable: false,
        maxParallel: 1,
        contextMultiplier: 1,
        carryContextRatio: 0,
        note: 'Streaming immediato dopo TTFT.'
      }
    ]
  },
  {
    id: 'rag-grounded',
    name: 'RAG Grounded Q&A',
    badge: 'RAG · 2-4',
    kind: 'rag',
    description: 'Riscrittura query, recupero vettoriale e sintesi ancorata alle fonti.',
    minAgents: 2,
    maxAgents: 4,
    defaultAgents: 3,
    scalable: true,
    deferOutputUntilLastStep: true,
    outputLockedMessage: 'In attesa di Vector Search e Sintesi Grounded...',
    steps: [
      {
        id: 'query-rewrite',
        label: 'Query Rewrite',
        role: 'router',
        promptTokens: 256,
        outputTokens: 128,
        iterations: 1,
        scalable: false,
        maxParallel: 1,
        contextMultiplier: 0.5,
        carryContextRatio: 0,
        note: 'Espansione query e filtri.'
      },
      {
        id: 'vector-search',
        label: 'Vector Search',
        role: 'retrieval',
        promptTokens: 128,
        outputTokens: 64,
        iterations: 1,
        externalIoSeconds: 0.25,
        transitionLabel: 'I/O',
        scalable: true,
        maxParallel: 3,
        contextMultiplier: 0.5,
        carryContextRatio: 0.2,
        note: 'Recupero chunk e reranking.'
      },
      {
        id: 'grounded-synthesis',
        label: 'Sintesi Grounded',
        role: 'synthesis',
        promptTokens: 2048,
        outputTokens: 512,
        iterations: 1,
        transitionLabel: 'CTX',
        scalable: false,
        maxParallel: 1,
        contextMultiplier: 1,
        carryContextRatio: 0.65,
        note: 'Generazione risposta finale citata.'
      }
    ]
  },
  {
    id: 'pr-review',
    name: 'PR Reviewer / Diff Agent',
    badge: 'Review · 2-6',
    kind: 'agent',
    description: 'Analisi diff, revisione profonda, controlli policy e report finale.',
    minAgents: 2,
    maxAgents: 6,
    defaultAgents: 4,
    scalable: true,
    deferOutputUntilLastStep: true,
    outputLockedMessage: 'In attesa del completamento di Deep Review e Report finale...',
    steps: [
      {
        id: 'triage-diff',
        label: 'Triage Diff',
        role: 'router',
        promptTokens: 768,
        outputTokens: 256,
        iterations: 1,
        scalable: false,
        maxParallel: 1,
        contextMultiplier: 0.6,
        carryContextRatio: 0
      },
      {
        id: 'deep-review',
        label: 'Deep Review',
        role: 'critic',
        promptTokens: 3072,
        outputTokens: 768,
        iterations: 1,
        transitionLabel: 'KV',
        scalable: true,
        maxParallel: 4,
        contextMultiplier: 1,
        carryContextRatio: 0.7
      },
      {
        id: 'policy-check',
        label: 'Policy Check',
        role: 'critic',
        promptTokens: 1536,
        outputTokens: 256,
        iterations: 1,
        transitionLabel: 'CHK',
        scalable: true,
        maxParallel: 2,
        contextMultiplier: 0.75,
        carryContextRatio: 0.5
      },
      {
        id: 'final-report',
        label: 'Report finale',
        role: 'synthesis',
        promptTokens: 1280,
        outputTokens: 512,
        iterations: 1,
        transitionLabel: 'SUM',
        scalable: false,
        maxParallel: 1,
        contextMultiplier: 0.85,
        carryContextRatio: 0.6
      }
    ]
  },
  {
    id: 'research-fan-out',
    name: 'Research Agent (Fan-out)',
    badge: 'Fan-out · 4-12',
    kind: 'agent',
    description: 'Pianificazione, ricerca/fetch parallela, estrazione map e sintesi reduce.',
    minAgents: 4,
    maxAgents: 12,
    defaultAgents: 4,
    scalable: true,
    deferOutputUntilLastStep: true,
    outputLockedMessage: 'In attesa di Map/Extract e Reduce/Report...',
    steps: [
      {
        id: 'planner',
        label: 'Planner',
        role: 'router',
        promptTokens: 512,
        outputTokens: 256,
        iterations: 1,
        scalable: false,
        maxParallel: 1,
        contextMultiplier: 0.5,
        carryContextRatio: 0
      },
      {
        id: 'search-fetch',
        label: 'Search & Fetch',
        role: 'retrieval',
        promptTokens: 256,
        outputTokens: 128,
        iterations: 3,
        externalIoSeconds: 0.8,
        transitionLabel: 'I/O',
        scalable: true,
        maxParallel: 4,
        contextMultiplier: 0.5,
        carryContextRatio: 0.25
      },
      {
        id: 'map-extract',
        label: 'Map / Extract',
        role: 'worker',
        promptTokens: 2560,
        outputTokens: 640,
        iterations: 3,
        transitionLabel: 'FAN',
        scalable: true,
        maxParallel: 8,
        contextMultiplier: 0.9,
        carryContextRatio: 0.55
      },
      {
        id: 'reduce-report',
        label: 'Reduce / Report',
        role: 'synthesis',
        promptTokens: 3072,
        outputTokens: 768,
        iterations: 1,
        transitionLabel: 'RED',
        scalable: false,
        maxParallel: 1,
        contextMultiplier: 1,
        carryContextRatio: 0.75
      }
    ]
  },
  {
    id: 'dev-loop',
    name: 'Multi-Step Dev Loop',
    badge: 'Loop · 3-12',
    kind: 'agent',
    description: 'Piano architetturale, implementazione iterativa, test/critica e wrap-up.',
    minAgents: 3,
    maxAgents: 12,
    defaultAgents: 4,
    scalable: true,
    deferOutputUntilLastStep: true,
    outputLockedMessage: 'In attesa del completamento del Dev Loop e Wrap-up...',
    steps: [
      {
        id: 'arch-plan',
        label: 'Arch Plan',
        role: 'router',
        promptTokens: 1024,
        outputTokens: 384,
        iterations: 1,
        scalable: false,
        maxParallel: 1,
        contextMultiplier: 0.7,
        carryContextRatio: 0
      },
      {
        id: 'implement',
        label: 'Implement',
        role: 'worker',
        promptTokens: 2560,
        outputTokens: 1024,
        iterations: 2,
        transitionLabel: 'CODE',
        scalable: true,
        maxParallel: 8,
        contextMultiplier: 1,
        carryContextRatio: 0.75
      },
      {
        id: 'critic-test',
        label: 'Critic & Test',
        role: 'critic',
        promptTokens: 2048,
        outputTokens: 512,
        iterations: 2,
        transitionLabel: 'TEST',
        scalable: true,
        maxParallel: 4,
        contextMultiplier: 0.9,
        carryContextRatio: 0.8
      },
      {
        id: 'wrap-up',
        label: 'Wrap-up',
        role: 'synthesis',
        promptTokens: 1024,
        outputTokens: 384,
        iterations: 1,
        transitionLabel: 'DONE',
        scalable: false,
        maxParallel: 1,
        contextMultiplier: 0.8,
        carryContextRatio: 0.65
      }
    ]
  }
]

export const DEFAULT_WORKFLOW_ID = WORKFLOW_PRESETS[0].id

export function getWorkflowPresetById(id: string | undefined): WorkflowPreset {
  if (!id) return WORKFLOW_PRESETS[0]
  return WORKFLOW_PRESETS.find(wf => wf.id === id) ?? WORKFLOW_PRESETS[0]
}

export function clampWorkflowAgents(preset: WorkflowPreset, rawCount: unknown): number {
  if (!preset.scalable || preset.maxAgents <= preset.minAgents) {
    return preset.defaultAgents
  }
  const parsed = typeof rawCount === 'number' ? rawCount : Number(rawCount)
  if (!Number.isFinite(parsed)) return preset.defaultAgents
  const rounded = Math.round(parsed)
  const hardMax = Math.min(AGENT_COUNT_MAX, preset.maxAgents)
  const hardMin = Math.max(1, preset.minAgents)
  return Math.min(hardMax, Math.max(hardMin, rounded))
}