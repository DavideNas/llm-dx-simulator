export type WorkflowKind = 'chat' | 'pipeline'

export type WorkflowStepRole =
  | 'input'
  | 'router'
  | 'retrieval'
  | 'generation'
  | 'critic'
  | 'synthesis'

export interface WorkflowStepDef {
  id: string
  label: string
  role: WorkflowStepRole
  /** Token di prompt (prefill) per singola iterazione */
  promptTokens: number
  /** Token generati (decode) per singola iterazione */
  outputTokens: number
  /** Moltiplicatore del contesto base selezionato dall'utente (default: 1) */
  contextMultiplier?: number
  /** Numero di iterazioni sequenziali di questo nodo (es. loop di fix) */
  iterations?: number
  /** Percentuale (0..1) di KV/contesto ereditata dallo step precedente */
  carryContextRatio?: number
  /** Latenza esterna I/O (search, MCP, tool, sandbox) separata dal tempo LLM */
  externalIoSeconds?: number
  /** Eventuale modello diverso da quello attivo nel simulatore */
  modelOverrideId?: string
  /** Breve nota tecnica mostrata nel pannello di ispezione del nodo */
  note?: string
}

export interface WorkflowPreset {
  id: string
  name: string
  kind: WorkflowKind
  badge: string
  description: string
  steps: WorkflowStepDef[]
}

export const WORKFLOW_PRESETS: WorkflowPreset[] = [
  {
    id: 'chat-simple',
    name: 'Chat / GenAI base',
    kind: 'chat',
    badge: 'Single turn',
    description:
      'Confronto diretto su singolo prompt: prefill del contesto e generazione streaming della risposta.',
    steps: [
      {
        id: 'single-turn',
        label: 'Risposta',
        role: 'generation',
        promptTokens: 512,
        outputTokens: 320,
        contextMultiplier: 1,
        iterations: 1,
        carryContextRatio: 0,
        note: 'Singolo turno standard senza chiamate a tool esterni.'
      }
    ]
  },
  {
    id: 'rag-qa',
    name: 'RAG Grounded Q&A',
    kind: 'pipeline',
    badge: '3 step',
    description:
      'Classificazione della query, retrieval esterno di chunk e sintesi finale su contesto lungo.',
    steps: [
      {
        id: 'rag-route',
        label: 'Query Rewrite',
        role: 'router',
        promptTokens: 384,
        outputTokens: 80,
        contextMultiplier: 0.25,
        iterations: 1,
        carryContextRatio: 0,
        note: 'Riscrittura e normalizzazione della richiesta per il motore di ricerca.'
      },
      {
        id: 'rag-retrieve',
        label: 'Vector Search',
        role: 'retrieval',
        promptTokens: 0,
        outputTokens: 0,
        contextMultiplier: 0,
        iterations: 1,
        externalIoSeconds: 0.35,
        note: 'Recupero chunk da indice vettoriale (tempo I/O esterno alla GPU).'
      },
      {
        id: 'rag-synth',
        label: 'Sintesi Grounded',
        role: 'synthesis',
        promptTokens: 4096,
        outputTokens: 380,
        contextMultiplier: 0.85,
        iterations: 1,
        carryContextRatio: 0.2,
        note: 'Prefill sui documenti recuperati e risposta con citazioni.'
      }
    ]
  },
  {
    id: 'pr-diff-review',
    name: 'PR Reviewer / Diff Agent',
    kind: 'pipeline',
    badge: '4 step',
    description:
      'Analisi del diff, controllo regole/architettura, revisione critica e riepilogo azionabile.',
    steps: [
      {
        id: 'pr-triage',
        label: 'Triage Diff',
        role: 'router',
        promptTokens: 1536,
        outputTokens: 140,
        contextMultiplier: 0.4,
        iterations: 1,
        carryContextRatio: 0,
        note: 'Individua file critici, dipendenze e possibili aree di rischio.'
      },
      {
        id: 'pr-analyze',
        label: 'Deep Review',
        role: 'generation',
        promptTokens: 5120,
        outputTokens: 420,
        contextMultiplier: 0.85,
        iterations: 1,
        carryContextRatio: 0.45,
        note: 'Lettura del diff esteso e individuazione bug o regressioni.'
      },
      {
        id: 'pr-critic',
        label: 'Policy Check',
        role: 'critic',
        promptTokens: 2048,
        outputTokens: 180,
        contextMultiplier: 0.75,
        iterations: 1,
        carryContextRatio: 0.65,
        externalIoSeconds: 0.2,
        note: 'Verifica falsi positivi e allineamento con lint/sicurezza.'
      },
      {
        id: 'pr-summary',
        label: 'Report finale',
        role: 'synthesis',
        promptTokens: 1280,
        outputTokens: 300,
        contextMultiplier: 0.75,
        iterations: 1,
        carryContextRatio: 0.7,
        note: 'Produce commenti inline e riepilogo prioritarizzato.'
      }
    ]
  },
  {
    id: 'research-fanout',
    name: 'Research Agent (Fan-out)',
    kind: 'pipeline',
    badge: '4 step',
    description:
      'Pianificazione multi-query, raccolta sorgenti esterne, estrazione appunti e report finale.',
    steps: [
      {
        id: 'res-plan',
        label: 'Planner',
        role: 'router',
        promptTokens: 512,
        outputTokens: 160,
        contextMultiplier: 0.3,
        iterations: 1,
        carryContextRatio: 0,
        note: 'Scompone il tema in sotto-domande mirate.'
      },
      {
        id: 'res-fetch',
        label: 'Search & Fetch',
        role: 'retrieval',
        promptTokens: 0,
        outputTokens: 0,
        contextMultiplier: 0,
        iterations: 3,
        externalIoSeconds: 0.45,
        note: 'Tre giri di ricerca/scraping esterni sequenziali.'
      },
      {
        id: 'res-extract',
        label: 'Map / Extract',
        role: 'generation',
        promptTokens: 2560,
        outputTokens: 180,
        contextMultiplier: 0.5,
        iterations: 3,
        carryContextRatio: 0.15,
        note: 'Estrae fatti e numeri da ciascun blocco di fonti.'
      },
      {
        id: 'res-reduce',
        label: 'Reduce / Report',
        role: 'synthesis',
        promptTokens: 4096,
        outputTokens: 520,
        contextMultiplier: 0.8,
        iterations: 1,
        carryContextRatio: 0.35,
        note: 'Consolida le note in un documento unico strutturato.'
      }
    ]
  },
  {
    id: 'dev-critic-loop',
    name: 'Multi-Step Dev Loop',
    kind: 'pipeline',
    badge: 'Loop ×2',
    description:
      'Ciclo iterativo Planner → Coder → Critic/Test → Fix per misurare l’accumulo di KV cache e tempo totale.',
    steps: [
      {
        id: 'dev-plan',
        label: 'Arch Plan',
        role: 'router',
        promptTokens: 768,
        outputTokens: 220,
        contextMultiplier: 0.4,
        iterations: 1,
        carryContextRatio: 0,
        note: 'Definisce file coinvolti, interfacce e criteri di test.'
      },
      {
        id: 'dev-code',
        label: 'Implement',
        role: 'generation',
        promptTokens: 3072,
        outputTokens: 520,
        contextMultiplier: 0.85,
        iterations: 2,
        carryContextRatio: 0.6,
        note: 'Generazione codice e patch su 2 passaggi.'
      },
      {
        id: 'dev-critic',
        label: 'Critic & Test',
        role: 'critic',
        promptTokens: 3584,
        outputTokens: 220,
        contextMultiplier: 0.85,
        iterations: 2,
        carryContextRatio: 0.8,
        externalIoSeconds: 0.4,
        note: 'Esecuzione test/lint esterni e revisione degli errori.'
      },
      {
        id: 'dev-final',
        label: 'Wrap-up',
        role: 'synthesis',
        promptTokens: 1536,
        outputTokens: 200,
        contextMultiplier: 0.75,
        iterations: 1,
        carryContextRatio: 0.85,
        note: 'Riepilogo delle modifiche finali e note di commit.'
      }
    ]
  }
]

export const DEFAULT_WORKFLOW_ID = WORKFLOW_PRESETS[0].id

export function getWorkflowPresetById(id: string | undefined): WorkflowPreset {
  if (!id) return WORKFLOW_PRESETS[0]
  return WORKFLOW_PRESETS.find(preset => preset.id === id) ?? WORKFLOW_PRESETS[0]
}