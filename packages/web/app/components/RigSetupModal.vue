<script setup lang="ts">
import type { HardwareProfile } from '~/types/simulator'
import { CPU_DOCS, GPU_DOCS, STORAGE_DOCS, findRamDoc } from '~/utils/hardwareDb'
import { buildHardwareProfileFromRig, parseAndResolveRig, type ParsedRigResult } from '~/utils/rigResolver'
import { deriveTelemetryFromRig, type DerivedTelemetry } from '~/utils/rigTelemetry'
import {
  clearPresetDraft,
  createPresetId,
  loadPresetDraft,
  saveAndPersistCustomPreset,
  savePresetDraft,
  type CustomPresetRecord
} from '~/utils/customPresets'

type CpuDocWithWatts = (typeof CPU_DOCS)[number] & {
  tdpWatts?: number
  watts?: number
  tdp?: number
}

const props = defineProps<{
  open: boolean
  lane: 'a' | 'b'
  initialProfile?: CustomPresetRecord | null
}>()

const emit = defineEmits<{
  close: []
  created: [profile: HardwareProfile, lane: 'a' | 'b']
}>()

const showPaste = ref(true)
const showAdvanced = ref(false)

const rigInput = ref(
  'ASUS-AI-AGENT e\' un PC desktop equipaggiato con processore , 32GB di memoria DDR5, SSD da 1TB e scheda video NVIDIA GeForce RTX 5060 Ti 16GB GDDR7. Bluetooth 5.3 e Wi-Fi 6E'
)

const selectedCpuId = ref('')
const selectedGpuId = ref('')
const selectedStorageId = ref('')
const ramKitLabel = ref('32GB DDR5')
const moboLabel = ref('')

const parsedRig = ref<ParsedRigResult | null>(null)
const derivedTelemetry = ref<DerivedTelemetry | null>(null)

const editingId = ref<string | null>(null)
const name = ref('Custom Rig')
const mode = ref<HardwareProfile['mode']>('dedicated')
const vramGb = ref(16)
const vramBandwidthGBs = ref(448)
const ramGb = ref(32)
const ramBandwidthGBs = ref(89.6)
const estimatedWatts = ref(275)

const ddr5MtPerSec = ref(5600)
const ramChannels = ref(2)

const conflictPreset = ref<CustomPresetRecord | null>(null)

const manualOverrides = ref({
  name: false,
  mode: false,
  vramGb: false,
  vramBandwidthGBs: false,
  ramGb: false,
  ramBandwidthGBs: false,
  ddr5MtPerSec: false,
  estimatedWatts: false
})

function sanitizeNumber(value: unknown, fallback: number, min = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(min, value)
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return Math.max(min, parsed)
  }
  return Math.max(min, fallback)
}

function readCpuWatts(cpu: CpuDocWithWatts | undefined | null): number | null {
  const raw = cpu?.tdpWatts ?? cpu?.watts ?? cpu?.tdp
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return Math.round(raw)
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw)
    if (Number.isFinite(parsed) && parsed > 0) return Math.round(parsed)
  }
  return null
}

const selectedCpuDoc = computed<CpuDocWithWatts | undefined>(() =>
  CPU_DOCS.find(c => c.id === selectedCpuId.value)
)

const selectedCpuWatts = computed<number | null>(() => readCpuWatts(selectedCpuDoc.value))

const displayWatts = computed(() =>
  Math.round(sanitizeNumber(estimatedWatts.value, derivedTelemetry.value?.estimatedWatts ?? 250, 1))
)

function isUnifiedContext(res: ParsedRigResult | null): boolean {
  return Boolean(
    res?.matchedCpu?.topology === 'unified' ||
    res?.matchedRam?.topology === 'unified' ||
    res?.matchedGpu?.memoryType === 'UNIFIED'
  )
}

function syncFromResult(res: ParsedRigResult, resetOverrides = false) {
  if (resetOverrides) {
    manualOverrides.value = {
      name: false,
      mode: false,
      vramGb: false,
      vramBandwidthGBs: false,
      ramGb: false,
      ramBandwidthGBs: false,
      ddr5MtPerSec: false,
      estimatedWatts: false
    }
  }

  parsedRig.value = res
  selectedCpuId.value = res.matchedCpu?.id ?? ''
  selectedGpuId.value = res.matchedGpu?.id ?? ''
  selectedStorageId.value = res.matchedStorage?.id ?? ''

  if (res.matchedRam) {
    ramKitLabel.value = res.matchedRam.name
    if (res.matchedRam.mtPerSec && !manualOverrides.value.ddr5MtPerSec) {
      ddr5MtPerSec.value = sanitizeNumber(res.matchedRam.mtPerSec, 5600, 800)
    }
    if (res.matchedRam.channels) {
      ramChannels.value = sanitizeNumber(res.matchedRam.channels, 2, 1)
    }
  } else if (res.ramGb) {
    ramKitLabel.value = isUnifiedContext(res) ? `${res.ramGb}GB Unified` : `${res.ramGb}GB DDR5`
  }

  const effectiveMode = manualOverrides.value.mode
    ? mode.value
    : isUnifiedContext(res)
      ? 'unified'
      : undefined

  const telemetry = deriveTelemetryFromRig(res, {
    ddr5MtPerSec: sanitizeNumber(ddr5MtPerSec.value, 5600, 800),
    ramChannels: sanitizeNumber(ramChannels.value, 2, 1),
    manualMode: effectiveMode
  })
  derivedTelemetry.value = telemetry

  const resolvedRamGb = sanitizeNumber(res.matchedRam?.capacityGb ?? telemetry.ramGb, 32, 1)
  const resolvedRamBw = sanitizeNumber(res.matchedRam?.bandwidthGBs ?? telemetry.ramBandwidthGBs, 89.6, 1)

  if (!manualOverrides.value.name) name.value = telemetry.name
  if (!manualOverrides.value.mode) mode.value = effectiveMode ?? telemetry.mode
  if (!manualOverrides.value.vramGb) vramGb.value = sanitizeNumber(telemetry.vramGb, 0, 0)
  if (!manualOverrides.value.vramBandwidthGBs) {
    vramBandwidthGBs.value = sanitizeNumber(telemetry.vramBandwidthGBs, 0, 0)
  }
  if (!manualOverrides.value.ramGb) ramGb.value = resolvedRamGb
  if (!manualOverrides.value.ramBandwidthGBs) ramBandwidthGBs.value = resolvedRamBw
  if (!manualOverrides.value.estimatedWatts) {
    estimatedWatts.value = sanitizeNumber(telemetry.estimatedWatts, 250, 1)
  }
}

function hydrateFromPreset(preset: CustomPresetRecord) {
  const fallbackTelemetry = deriveTelemetryFromRig(parseAndResolveRig(preset.name || 'Custom Rig'))

  editingId.value = preset.isCustom ? preset.id : null
  name.value = preset.name || fallbackTelemetry.name
  mode.value = preset.mode ?? fallbackTelemetry.mode
  vramGb.value = sanitizeNumber(preset.vramGb, fallbackTelemetry.vramGb, 0)
  vramBandwidthGBs.value = sanitizeNumber(preset.vramBandwidthGBs, fallbackTelemetry.vramBandwidthGBs, 0)
  ramGb.value = sanitizeNumber(preset.ramGb, fallbackTelemetry.ramGb, 1)
  ramBandwidthGBs.value = sanitizeNumber(preset.ramBandwidthGBs, fallbackTelemetry.ramBandwidthGBs, 1)

  const hasValidWatts =
    typeof preset.tdpWatts === 'number' && Number.isFinite(preset.tdpWatts) && preset.tdpWatts > 0
  estimatedWatts.value = hasValidWatts ? Math.round(preset.tdpWatts) : fallbackTelemetry.estimatedWatts

  const d = preset.draft
  rigInput.value = d?.rawInput || preset.name
  selectedCpuId.value = d?.cpuId ?? ''
  selectedGpuId.value = d?.gpuId ?? ''
  selectedStorageId.value = d?.storageId ?? ''
  ramKitLabel.value = d?.ramKitLabel ?? `${ramGb.value}GB ${mode.value === 'unified' ? 'Unified' : 'DDR5'}`
  moboLabel.value = d?.moboLabel ?? ''
  ddr5MtPerSec.value = sanitizeNumber(d?.ddr5MtPerSec, 5600, 800)
  ramChannels.value = sanitizeNumber(d?.ramChannels, 2, 1)

  manualOverrides.value = {
    name: true,
    mode: true,
    vramGb: true,
    vramBandwidthGBs: true,
    ramGb: true,
    ramBandwidthGBs: true,
    ddr5MtPerSec: true,
    estimatedWatts: hasValidWatts
  }

  const res = parseAndResolveRig(rigInput.value)
  res.matchedCpu = CPU_DOCS.find(c => c.id === selectedCpuId.value)
  res.matchedGpu = GPU_DOCS.find(g => g.id === selectedGpuId.value)
  res.matchedStorage = STORAGE_DOCS.find(s => s.id === selectedStorageId.value)
  res.matchedRam =
    findRamDoc(ramKitLabel.value, {
      topology: res.matchedCpu?.topology ?? (mode.value === 'unified' ? 'unified' : undefined),
      capacityGb: ramGb.value
    }) ?? undefined
  res.ramGb = ramGb.value
  parsedRig.value = res

  const refreshed = deriveTelemetryFromRig(res, {
    ddr5MtPerSec: ddr5MtPerSec.value,
    ramChannels: ramChannels.value,
    manualMode: mode.value
  })
  derivedTelemetry.value = refreshed
  if (!hasValidWatts) {
    estimatedWatts.value = refreshed.estimatedWatts
  }
}

function runParse(forceResetOverrides = false) {
  syncFromResult(parseAndResolveRig(rigInput.value), forceResetOverrides)
}

function onSlotChange() {
  const cpu = CPU_DOCS.find(c => c.id === selectedCpuId.value)
  const gpu = GPU_DOCS.find(g => g.id === selectedGpuId.value)
  const storage = STORAGE_DOCS.find(s => s.id === selectedStorageId.value)
  const ramMatch = ramKitLabel.value.match(/(\d{1,3})\s?GB/i)
  const capacityGb = ramMatch ? Number(ramMatch[1]) : undefined

  const summary = [
    cpu?.name,
    gpu ? `${gpu.name} ${gpu.vramGb}GB` : undefined,
    ramKitLabel.value || undefined,
    storage?.name,
    moboLabel.value || undefined
  ]
    .filter(Boolean)
    .join(' · ')

  const res = parseAndResolveRig(summary || rigInput.value)
  res.matchedCpu = cpu
  res.matchedGpu = gpu
  res.matchedStorage = storage
  res.matchedRam =
    findRamDoc(ramKitLabel.value || summary, {
      topology: cpu?.topology,
      capacityGb
    }) ?? undefined
  if (capacityGb) res.ramGb = capacityGb

  syncFromResult(res, false)
}

function recalculateRamBandwidth(forceFromFormula = false) {
  const safeMt = sanitizeNumber(ddr5MtPerSec.value, 5600, 800)
  const safeCh = sanitizeNumber(ramChannels.value, 2, 1)
  ddr5MtPerSec.value = safeMt
  ramChannels.value = safeCh

  if (!parsedRig.value) return
  const telemetry = deriveTelemetryFromRig(parsedRig.value, {
    ddr5MtPerSec: safeMt,
    ramChannels: safeCh,
    manualMode: manualOverrides.value.mode ? mode.value : undefined
  })
  derivedTelemetry.value = telemetry

  const formulaBw = Number(((safeMt * 8 * safeCh) / 1000).toFixed(1))
  const resolvedRamBw = forceFromFormula
    ? formulaBw
    : (parsedRig.value.matchedRam?.bandwidthGBs ?? telemetry.ramBandwidthGBs)

  if (!manualOverrides.value.ramBandwidthGBs || forceFromFormula) {
    ramBandwidthGBs.value = sanitizeNumber(resolvedRamBw, formulaBw, 1)
    if (forceFromFormula) manualOverrides.value.ramBandwidthGBs = false
  }
  if (!manualOverrides.value.estimatedWatts) {
    estimatedWatts.value = sanitizeNumber(telemetry.estimatedWatts, 250, 1)
  }
}

function onNumericBlur(
  field: 'estimatedWatts' | 'vramGb' | 'vramBandwidthGBs' | 'ramBandwidthGBs' | 'ddr5MtPerSec'
) {
  const fallbackTelemetry =
    derivedTelemetry.value ??
    deriveTelemetryFromRig(parsedRig.value ?? parseAndResolveRig(rigInput.value), {
      ddr5MtPerSec: sanitizeNumber(ddr5MtPerSec.value, 5600, 800),
      ramChannels: sanitizeNumber(ramChannels.value, 2, 1)
    })

  if (field === 'estimatedWatts') {
    if (!Number.isFinite(estimatedWatts.value) || estimatedWatts.value <= 0) {
      manualOverrides.value.estimatedWatts = false
      estimatedWatts.value = fallbackTelemetry.estimatedWatts
    }
  } else if (field === 'vramGb') {
    if (!Number.isFinite(vramGb.value) || vramGb.value < 0) {
      manualOverrides.value.vramGb = false
      vramGb.value = fallbackTelemetry.vramGb
    }
  } else if (field === 'vramBandwidthGBs') {
    if (!Number.isFinite(vramBandwidthGBs.value) || vramBandwidthGBs.value < 0) {
      manualOverrides.value.vramBandwidthGBs = false
      vramBandwidthGBs.value = fallbackTelemetry.vramBandwidthGBs
    }
  } else if (field === 'ramBandwidthGBs') {
    if (!Number.isFinite(ramBandwidthGBs.value) || ramBandwidthGBs.value <= 0) {
      manualOverrides.value.ramBandwidthGBs = false
      ramBandwidthGBs.value = fallbackTelemetry.ramBandwidthGBs
    }
  } else if (field === 'ddr5MtPerSec') {
    if (!Number.isFinite(ddr5MtPerSec.value) || ddr5MtPerSec.value < 800) {
      manualOverrides.value.ddr5MtPerSec = false
      ddr5MtPerSec.value = 5600
      recalculateRamBandwidth()
    }
  }
}

function buildRecord(targetId: string): CustomPresetRecord {
  const base = parsedRig.value ?? parseAndResolveRig(rigInput.value)
  const fallbackTelemetry = deriveTelemetryFromRig(base, {
    ddr5MtPerSec: sanitizeNumber(ddr5MtPerSec.value, 5600, 800),
    ramChannels: sanitizeNumber(ramChannels.value, 2, 1)
  })
  const cleanName = name.value.trim() || fallbackTelemetry.name || 'Custom Rig'

  const safeVramGb = sanitizeNumber(vramGb.value, fallbackTelemetry.vramGb, 0)
  const safeVramBw = sanitizeNumber(vramBandwidthGBs.value, fallbackTelemetry.vramBandwidthGBs, 0)
  const safeRamGb = sanitizeNumber(ramGb.value, fallbackTelemetry.ramGb, 1)
  const safeRamBw = sanitizeNumber(ramBandwidthGBs.value, fallbackTelemetry.ramBandwidthGBs, 1)
  const safeWatts = Math.round(sanitizeNumber(estimatedWatts.value, fallbackTelemetry.estimatedWatts, 1))

  return {
    ...buildHardwareProfileFromRig(base, {
      vramGb: safeVramGb,
      vramBandwidthGBs: safeVramBw,
      ramGb: safeRamGb,
      ramBandwidthGBs: safeRamBw,
      tdpWatts: safeWatts
    }),
    id: targetId,
    name: cleanName,
    mode: mode.value,
    isCustom: true,
    draft: {
      rawInput: rigInput.value,
      cpuId: selectedCpuId.value || undefined,
      gpuId: selectedGpuId.value || undefined,
      storageId: selectedStorageId.value || undefined,
      ramKitLabel: ramKitLabel.value,
      moboLabel: moboLabel.value,
      ddr5MtPerSec: sanitizeNumber(ddr5MtPerSec.value, 5600, 800),
      ramChannels: sanitizeNumber(ramChannels.value, 2, 1)
    }
  }
}

function commitSave(options?: { replaceId?: string; allowRenameCollision?: boolean }) {
  const cleanName = name.value.trim() || derivedTelemetry.value?.name || 'Custom Rig'
  const targetId = options?.replaceId ?? editingId.value ?? createPresetId(cleanName)
  const record = buildRecord(targetId)

  const res = saveAndPersistCustomPreset(record, {
    replaceId: targetId,
    allowRenameCollision: options?.allowRenameCollision
  })

  if (res.conflictWith) {
    conflictPreset.value = res.conflictWith
    return
  }

  conflictPreset.value = null
  clearPresetDraft()
  emit('created', res.saved, props.lane)
  emit('close')
}

function saveProfile() {
  commitSave()
}

function overwriteConflict() {
  if (!conflictPreset.value) return
  commitSave({ replaceId: conflictPreset.value.id, allowRenameCollision: true })
}

function saveAsCopy() {
  const cleanName = `${name.value.trim() || 'Custom Rig'} (Copy)`
  name.value = cleanName
  commitSave({ replaceId: createPresetId(cleanName), allowRenameCollision: false })
}

watch(
  [name, rigInput, selectedCpuId, selectedGpuId, selectedStorageId, ramKitLabel, moboLabel],
  () => {
    if (!props.open || editingId.value) return
    savePresetDraft({
      name: name.value,
      draft: {
        rawInput: rigInput.value,
        cpuId: selectedCpuId.value || undefined,
        gpuId: selectedGpuId.value || undefined,
        storageId: selectedStorageId.value || undefined,
        ramKitLabel: ramKitLabel.value,
        moboLabel: moboLabel.value,
        ddr5MtPerSec: sanitizeNumber(ddr5MtPerSec.value, 5600, 800),
        ramChannels: sanitizeNumber(ramChannels.value, 2, 1)
      }
    })
  }
)

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return
    conflictPreset.value = null

    if (props.initialProfile) {
      hydrateFromPreset(props.initialProfile)
      return
    }

    editingId.value = null
    const draft = loadPresetDraft()
    if (draft?.name) {
      name.value = draft.name
      manualOverrides.value.name = true
    }
    if (draft?.draft) {
      rigInput.value = draft.draft.rawInput ?? rigInput.value
      selectedCpuId.value = draft.draft.cpuId ?? ''
      selectedGpuId.value = draft.draft.gpuId ?? ''
      selectedStorageId.value = draft.draft.storageId ?? ''
      ramKitLabel.value = draft.draft.ramKitLabel ?? '32GB DDR5'
      moboLabel.value = draft.draft.moboLabel ?? ''
      ddr5MtPerSec.value = sanitizeNumber(draft.draft.ddr5MtPerSec, 5600, 800)
      ramChannels.value = sanitizeNumber(draft.draft.ramChannels, 2, 1)
    }
    if (!parsedRig.value) runParse(false)
  }
)
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      @click.self="emit('close')"
    >
      <div class="w-full max-w-2xl rounded-2xl border border-slate-800 bg-slate-900 p-5 text-slate-100 shadow-2xl">
        <div class="flex items-center justify-between border-b border-slate-800 pb-3">
          <div>
            <h3 class="text-base font-semibold text-white">
              {{ editingId ? 'Modifica Rig Custom' : 'Rig Builder' }} — Lane {{ lane.toUpperCase() }}
            </h3>
            <p class="text-xs text-slate-400">
              Componenti risolti dal DB locale; nome univoco e aggiornamento in-place.
            </p>
          </div>
          <div class="flex items-center gap-2">
            <button
              type="button"
              class="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
              @click="showPaste = !showPaste"
            >
              {{ showPaste ? 'Nascondi testo' : 'Paste Rig' }}
            </button>
            <button
              type="button"
              class="rounded-lg border border-slate-700 bg-slate-800/70 px-2.5 py-1 text-[11px] text-slate-300 hover:border-sky-500 hover:text-white"
              @click="runParse(true)"
            >
              Reset DB
            </button>
            <button
              type="button"
              class="rounded-md px-2 py-1 text-sm text-slate-400 hover:bg-slate-800 hover:text-white"
              @click="emit('close')"
            >
              ✕
            </button>
          </div>
        </div>

        <!-- Nome univoco sempre visibile -->
        <div class="mt-3">
          <label class="block text-xs font-medium text-slate-300">
            Nome configurazione (univoco)
            <input
              v-model="name"
              type="text"
              placeholder='es. "PC Spec 2025 Intel" o "PC custom AMD TOP"'
              class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white focus:border-sky-500 focus:outline-none"
              @input="manualOverrides.name = true; conflictPreset = null"
            >
          </label>
        </div>

        <!-- Banner conflitto nome -->
        <div
          v-if="conflictPreset"
          class="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
        >
          <span>
            Esiste già un rig chiamato <strong>"{{ conflictPreset.name }}"</strong>.
          </span>
          <div class="flex gap-2">
            <button
              type="button"
              class="rounded bg-amber-400 px-2.5 py-1 font-semibold text-slate-950 hover:bg-amber-300"
              @click="overwriteConflict"
            >
              Aggiorna esistente
            </button>
            <button
              type="button"
              class="rounded border border-amber-400/50 px-2.5 py-1 text-amber-100 hover:bg-amber-500/20"
              @click="saveAsCopy"
            >
              Salva come copia
            </button>
          </div>
        </div>

        <div v-if="showPaste" class="mt-3 space-y-2">
          <div class="flex gap-2">
            <textarea
              v-model="rigInput"
              rows="2"
              class="flex-1 rounded-lg border border-slate-700 bg-slate-950 p-2.5 font-mono text-xs text-slate-100"
            />
            <button
              type="button"
              class="self-start rounded-lg bg-sky-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
              @click="runParse(false)"
            >
              Analizza
            </button>
          </div>
          <div v-if="derivedTelemetry?.notes.length || parsedRig?.warnings.length" class="text-xs text-slate-400">
            {{ derivedTelemetry?.notes[0] || parsedRig?.warnings[0] }}
          </div>
        </div>

        <!-- Tabella compatta a righe -->
        <div class="mt-4 divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-950/60 text-sm">
          <div class="grid grid-cols-[68px_26px_1fr_auto] items-center gap-2 px-3 py-2">
            <span class="text-xs font-semibold text-slate-400">CPU</span>
            <button type="button" class="text-slate-500 hover:text-rose-400" @click="selectedCpuId = ''; onSlotChange()">✕</button>
            <select
              v-model="selectedCpuId"
              class="rounded border border-slate-800 bg-slate-900 px-2 py-1 text-sky-300"
              @change="onSlotChange"
            >
              <option value="">Non rilevata (stima host)</option>
              <option v-for="c in CPU_DOCS" :key="c.id" :value="c.id">{{ c.name }}</option>
            </select>
            <span
              class="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300"
              :title="`Totale rig stimato: ${displayWatts}W`"
            >
              {{ selectedCpuWatts !== null ? `${selectedCpuWatts}W` : `${displayWatts}W` }}
            </span>
          </div>

          <div class="grid grid-cols-[68px_26px_1fr_auto] items-center gap-2 px-3 py-2">
            <span class="text-xs font-semibold text-slate-400">GPU</span>
            <button type="button" class="text-slate-500 hover:text-rose-400" @click="selectedGpuId = ''; onSlotChange()">✕</button>
            <select
              v-model="selectedGpuId"
              class="rounded border border-slate-800 bg-slate-900 px-2 py-1 text-sky-300"
              @change="onSlotChange"
            >
              <option value="">Seleziona GPU</option>
              <option v-for="g in GPU_DOCS" :key="g.id" :value="g.id">{{ g.name }}</option>
            </select>
            <span class="rounded bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-300">
              {{ vramGb }}GB · {{ vramBandwidthGBs }} GB/s
            </span>
          </div>

          <div class="grid grid-cols-[68px_26px_1fr_auto] items-center gap-2 px-3 py-2">
            <span class="text-xs font-semibold text-slate-400">RAM</span>
            <button type="button" class="text-slate-500 hover:text-rose-400" @click="ramKitLabel = ''; onSlotChange()">✕</button>
            <input
              v-model="ramKitLabel"
              type="text"
              placeholder="es. 32GB DDR5-6000 o 128GB Unified"
              class="rounded border border-slate-800 bg-slate-900 px-2 py-1 text-sky-300"
              @change="onSlotChange"
            >
            <span class="rounded bg-sky-500/15 px-2 py-0.5 text-[11px] text-sky-300">
              {{ ramGb }}GB · {{ ramBandwidthGBs }} GB/s
            </span>
          </div>

          <div class="grid grid-cols-[68px_26px_1fr_auto] items-center gap-2 px-3 py-2">
            <span class="text-xs font-semibold text-slate-400">SSD</span>
            <button type="button" class="text-slate-500 hover:text-rose-400" @click="selectedStorageId = ''; onSlotChange()">✕</button>
            <select
              v-model="selectedStorageId"
              class="rounded border border-slate-800 bg-slate-900 px-2 py-1 text-sky-300"
              @change="onSlotChange"
            >
              <option value="">Opzionale</option>
              <option v-for="s in STORAGE_DOCS" :key="s.id" :value="s.id">{{ s.name }}</option>
            </select>
            <span class="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
              {{ parsedRig?.matchedStorage?.seqReadGBs ?? '—' }} GB/s
            </span>
          </div>

          <div class="grid grid-cols-[68px_26px_1fr_auto] items-center gap-2 px-3 py-2">
            <span class="text-xs font-semibold text-slate-400">MBD</span>
            <button type="button" class="text-slate-500 hover:text-rose-400" @click="moboLabel = ''">✕</button>
            <input
              v-model="moboLabel"
              type="text"
              placeholder="es. ASRock X870E Nova WiFi (opzionale)"
              class="rounded border border-slate-800 bg-slate-900 px-2 py-1 text-slate-200"
            >
            <span class="text-[11px] text-slate-500">{{ mode }}</span>
          </div>
        </div>

        <!-- Override tecnici collassabili -->
        <div class="mt-3">
          <button
            type="button"
            class="text-xs text-slate-400 hover:text-white"
            @click="showAdvanced = !showAdvanced"
          >
            {{ showAdvanced ? '▾ Nascondi override tecnici' : '▸ Override tecnici (modalità, canali, VRAM, BW, load)' }}
          </button>

          <div v-if="showAdvanced" class="mt-2 grid gap-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs sm:grid-cols-3">
            <label>
              Modalità
              <select
                v-model="mode"
                class="mt-1 w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-white"
                @change="manualOverrides.mode = true"
              >
                <option value="dedicated">dedicated</option>
                <option value="hybrid-offload">hybrid-offload</option>
                <option value="unified">unified</option>
                <option value="cpu-only">cpu-only</option>
              </select>
            </label>
            <label>
              Frequenza RAM (MT/s)
              <input
                v-model.number="ddr5MtPerSec"
                type="number"
                min="800"
                step="100"
                list="ram-mts-presets"
                placeholder="es. 5600, 6400, 8533"
                class="mt-1 w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-white"
                @input="manualOverrides.ddr5MtPerSec = true; recalculateRamBandwidth()"
                @blur="onNumericBlur('ddr5MtPerSec')"
              >
              <datalist id="ram-mts-presets">
                <option value="3200" label="DDR4-3200" />
                <option value="4800" />
                <option value="5600" />
                <option value="6000" />
                <option value="6400" />
                <option value="8533" />
              </datalist>
            </label>
            <label>
              Canali RAM
              <select
                v-model.number="ramChannels"
                class="mt-1 w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-white"
                @change="recalculateRamBandwidth"
              >
                <option :value="1">1x</option>
                <option :value="2">2x</option>
                <option :value="4">4x</option>
                <option :value="8">8x</option>
              </select>
            </label>
            <label>
              Load (W)
              <input
                v-model.number="estimatedWatts"
                type="number"
                min="1"
                class="mt-1 w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-white"
                @input="manualOverrides.estimatedWatts = true"
                @blur="onNumericBlur('estimatedWatts')"
              >
            </label>
            <label>
              VRAM (GB)
              <input
                v-model.number="vramGb"
                type="number"
                min="0"
                class="mt-1 w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-white"
                @input="manualOverrides.vramGb = true"
                @blur="onNumericBlur('vramGb')"
              >
            </label>
            <label>
              BW VRAM (GB/s)
              <input
                v-model.number="vramBandwidthGBs"
                type="number"
                min="1"
                class="mt-1 w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-white"
                @input="manualOverrides.vramBandwidthGBs = true"
                @blur="onNumericBlur('vramBandwidthGBs')"
              >
            </label>
            <div class="flex items-end gap-2 sm:col-span-3">
              <label class="flex-1">
                BW RAM (GB/s)
                <input
                  v-model.number="ramBandwidthGBs"
                  type="number"
                  min="1"
                  step="0.1"
                  class="mt-1 w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-white"
                  @input="manualOverrides.ramBandwidthGBs = true"
                  @blur="onNumericBlur('ramBandwidthGBs')"
                >
              </label>
              <button
                type="button"
                class="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] text-slate-200 hover:border-sky-500 hover:text-white"
                @click="recalculateRamBandwidth(true)"
              >
                Applica formula
              </button>
            </div>
          </div>
        </div>

        <div class="mt-4 flex justify-end gap-2 border-t border-slate-800 pt-3">
          <button
            type="button"
            class="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
            @click="emit('close')"
          >
            Annulla
          </button>
          <button
            type="button"
            class="rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            @click="saveProfile"
          >
            {{ editingId ? 'Aggiorna rig' : 'Salva e applica' }} a Lane {{ lane.toUpperCase() }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>