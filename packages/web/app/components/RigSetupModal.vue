<script setup lang="ts">
import type { HardwareProfile } from '~/types/simulator'
import {
  CPU_DOCS,
  GPU_DOCS,
  RAM_DOCS,
  RIG_CATEGORIES,
  MIN_RAM_CAPACITY_GB,
  canEnableDualGpu,
  findRamDoc,
  getCompatibleGpus,
  getCompatibleRamOptions,
  getCompatibleRamProfiles,
  type CpuDoc,
  type GpuDoc,
  type RamDoc,
  type RigCategory
} from '~/utils/hardwareDb'
import {
  applyPresetVariant,
  getDefaultSetupsByCategory,
  type PresetEditableField,
  type PresetVariantDefinition,
  type ResolvedDefaultSetup
} from '~/utils/defaultSetups'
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
import { usesAtxPsu } from '~/utils/psuPower'

type CpuDocWithWatts = CpuDoc & {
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

const CATEGORY_LABELS: Record<RigCategory, string> = {
  pc: 'PC Desktop',
  workstation: 'Workstation',
  mac: 'Mac',
  macbook: 'MacBook',
  laptop: 'Laptop',
  mini: 'Mini PC'
}

const showPaste = ref(false)
const showAdvanced = ref(false)

const activeCategory = ref<RigCategory>('pc')
const selectedDefaultSetupId = ref('')
const selectedVariantId = ref('')
const isPartsLocked = ref(false)
const editableFields = ref<PresetEditableField[]>([])
const presetVariants = ref<PresetVariantDefinition[]>([])
const allowEdgeRamSelection = ref(false)
const edgeRamCapacityOptions = ref<number[]>([])

const rigInput = ref(
  "ASUS-AI-AGENT e' un PC desktop equipaggiato con processore , 32GB di memoria DDR5, SSD da 1TB e scheda video NVIDIA GeForce RTX 5060 Ti 16GB GDDR7. Bluetooth 5.3 e Wi-Fi 6E"
)

const selectedCpuId = ref('')
const selectedGpuId = ref('')
const dualGpuEnabled = ref(false)
const selectedSecondaryGpuId = ref('')

const selectedRamProfileId = ref('')
const ramMtPerSec = ref(5600)
const ramCapacityGb = ref(32)
const ramKitLabel = ref('32GB DDR5')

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

function pickClosestOption(options: number[], target: number, fallback: number): number {
  if (!options.length) return fallback
  if (options.includes(target)) return target

  return [...options].sort((a, b) => {
    const diffA = Math.abs(a - target)
    const diffB = Math.abs(b - target)
    if (diffA !== diffB) return diffA - diffB
    return a - b
  })[0]
}

function resolveSafeRamSpeed(
  options: number[],
  currentValue: number,
  fallbackValue: number
): number {
  if (!options.length) {
    return sanitizeNumber(fallbackValue, 5600, 800)
  }
  return pickClosestOption(options, currentValue, fallbackValue)
}

function onSelectWheel(
  event: WheelEvent,
  options: Array<string | number>,
  currentValue: string | number,
  onCommit: (nextValue: string | number) => void,
  disabled = false
) {
  if (disabled || options.length <= 1) return

  const currentIndex = options.findIndex(opt => String(opt) === String(currentValue))
  const direction = event.deltaY > 0 ? 1 : -1
  const baseIndex = currentIndex === -1 ? 0 : currentIndex
  const nextIndex = Math.min(options.length - 1, Math.max(0, baseIndex + direction))

  if (nextIndex === baseIndex) return
  onCommit(options[nextIndex])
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

function inferCategoryFromCpu(cpu: CpuDoc | undefined): RigCategory {
  if (!cpu?.categories?.length) return 'pc'
  if (cpu.categories.includes(activeCategory.value)) return activeCategory.value
  return cpu.categories[0]
}

function isAppleOrUnifiedGpu(gpu: GpuDoc): boolean {
  const lower = gpu.name.toLowerCase()
  return (
    gpu.vendor === 'apple' ||
    lower.startsWith('apple ') ||
    gpu.memoryType === 'UNIFIED' ||
    Boolean(gpu.unified)
  )
}

function formatGpuOptionLabel(gpu: GpuDoc): string {
  if (isAppleOrUnifiedGpu(gpu)) {
    return /\(unified\)|\(unificata\)/i.test(gpu.name)
      ? gpu.name
      : `${gpu.name} (Unificata)`
  }
  return `${gpu.name} (${gpu.vramGb}GB)`
}

const availableDefaultSetups = computed<ResolvedDefaultSetup[]>(() =>
  getDefaultSetupsByCategory(activeCategory.value)
)

const defaultSetupWheelOptions = computed<string[]>(() => {
  const ids = availableDefaultSetups.value.map(i => i.definition.id)
  return activeCategory.value === 'mini' ? ids : ['', ...ids]
})

const activeDefaultSetup = computed<ResolvedDefaultSetup | undefined>(() =>
  availableDefaultSetups.value.find(item => item.definition.id === selectedDefaultSetupId.value)
)

const canEditVariant = computed<boolean>(
  () => presetVariants.value.length > 1 && editableFields.value.includes('variantId')
)

const activePresetVariant = computed<PresetVariantDefinition | undefined>(() =>
  presetVariants.value.find(v => v.id === selectedVariantId.value)
)

const activePresetHint = computed<string | undefined>(() => {
  const item = activeDefaultSetup.value
  if (!item) return undefined
  return (
    activePresetVariant.value?.hint ??
    item.hint ??
    item.definition.hint ??
    item.profile.hint
  )
})

const isVariantRamLocked = computed<boolean>(
  () => isPartsLocked.value && canEditVariant.value && Boolean(activePresetVariant.value)
)

const canEditWatts = computed<boolean>(
  () => !isPartsLocked.value || editableFields.value.includes('estimatedWatts')
)

const isRamLocked = computed<boolean>(() => {
  if (!isPartsLocked.value) return false
  if (isVariantRamLocked.value) return true
  if (allowEdgeRamSelection.value || editableFields.value.includes('ramGb')) return false
  return true
})

const minRamCapacity = computed<number>(() =>
  allowEdgeRamSelection.value || activeCategory.value === 'mini' ? 1 : MIN_RAM_CAPACITY_GB
)

const activeDefaultCpuLabel = computed(() => {
  const item = activeDefaultSetup.value
  if (!item) return 'Non rilevata (stima host)'
  return item.cpuName || item.profile.components?.cpu || item.definition.name
})

const activeDefaultGpuLabel = computed(() => {
  const item = activeDefaultSetup.value
  if (!item) return 'Seleziona GPU'
  return (
    item.gpuName ||
    item.profile.components?.gpu ||
    (item.definition.mode === 'cpu-only' ? 'Nessuna (CPU/Edge)' : 'Integrata / Unificata')
  )
})

const filteredCpus = computed<CpuDocWithWatts[]>(() =>
  CPU_DOCS.filter(c => !c.categories?.length || c.categories.includes(activeCategory.value))
)

const selectedCpuDoc = computed<CpuDocWithWatts | undefined>(() =>
  CPU_DOCS.find(c => c.id === selectedCpuId.value)
)

const selectedCpuWatts = computed<number | null>(() => readCpuWatts(selectedCpuDoc.value))

const compatibleGpus = computed<GpuDoc[]>(() => {
  const list = getCompatibleGpus(selectedCpuDoc.value, GPU_DOCS, activeCategory.value)
  if (
    (activeCategory.value === 'laptop' ||
      activeCategory.value === 'pc' ||
      activeCategory.value === 'workstation') &&
    selectedCpuDoc.value?.topology !== 'unified'
  ) {
    return list.filter(g => !isAppleOrUnifiedGpu(g))
  }
  return list
})

const dualGpuAllowed = computed<boolean>(() =>
  canEnableDualGpu(selectedCpuDoc.value, activeCategory.value)
)

const isSharedLaneMultiGpuWarning = computed<boolean>(() => {
  const cpu = selectedCpuDoc.value
  if (!dualGpuEnabled.value || !dualGpuAllowed.value || !cpu) return false
  return cpu.socket !== 'sTR5' && cpu.socket !== 'SP5'
})

const compatibleRamProfiles = computed<RamDoc[]>(() =>
  getCompatibleRamProfiles(selectedCpuDoc.value, RAM_DOCS, activeCategory.value)
)

const selectedRamProfile = computed<RamDoc | undefined>(() =>
  RAM_DOCS.find(r => r.id === selectedRamProfileId.value) ?? compatibleRamProfiles.value[0]
)

const compatibleRamOptions = computed(() => {
  const base = getCompatibleRamOptions(selectedCpuDoc.value, selectedRamProfile.value)

  if (isVariantRamLocked.value && activePresetVariant.value) {
    const skuRam = activePresetVariant.value.ramGb
    const skuMt = activePresetVariant.value.mtPerSec ?? base.defaultMtPerSec
    return {
      ...base,
      mtPerSecOptions: [skuMt],
      defaultMtPerSec: skuMt,
      capacitiesGb: [skuRam],
      defaultCapacityGb: skuRam
    }
  }

  if (isPartsLocked.value) {
    const cap = ramCapacityGb.value > 0 ? ramCapacityGb.value : base.defaultCapacityGb
    const mt = ramMtPerSec.value > 0 ? ramMtPerSec.value : base.defaultMtPerSec
    return {
      ...base,
      mtPerSecOptions: base.mtPerSecOptions.length ? base.mtPerSecOptions : [mt],
      defaultMtPerSec: mt,
      capacitiesGb: base.capacitiesGb.includes(cap) ? base.capacitiesGb : [cap],
      defaultCapacityGb: cap
    }
  }

  if (!allowEdgeRamSelection.value && !edgeRamCapacityOptions.value.length) {
    return base
  }

  const edgeCaps = edgeRamCapacityOptions.value.length
    ? Array.from(new Set(edgeRamCapacityOptions.value)).sort((a, b) => a - b)
    : base.capacitiesGb.filter(cap => cap <= 16)

  const capacitiesGb = edgeCaps.length ? edgeCaps : base.capacitiesGb
  const defaultCapacityGb = capacitiesGb.includes(ramCapacityGb.value)
    ? ramCapacityGb.value
    : capacitiesGb.includes(base.defaultCapacityGb)
      ? base.defaultCapacityGb
      : capacitiesGb[capacitiesGb.length - 1]

  return {
    ...base,
    capacitiesGb,
    defaultCapacityGb
  }
})

const isCpuSingleOption = computed<boolean>(() =>
  filteredCpus.value.length <= 1 && Boolean(selectedCpuId.value)
)

const isGpuSingleOption = computed<boolean>(() =>
  compatibleGpus.value.length <= 1 && Boolean(selectedGpuId.value)
)

const isRamSpeedSingleOption = computed<boolean>(() =>
  compatibleRamOptions.value.mtPerSecOptions.length <= 1
)

const isRamSizeSingleOption = computed<boolean>(() =>
  compatibleRamOptions.value.capacitiesGb.length <= 1
)

const isRamFullyFixed = computed<boolean>(() =>
  isRamLocked.value || (isRamSpeedSingleOption.value && isRamSizeSingleOption.value)
)

const lockedSelectClass =
  'disabled:cursor-not-allowed disabled:border-sky-900/50 disabled:bg-sky-950/35 disabled:text-sky-300/60 disabled:opacity-90'

const primaryGpuDoc = computed<GpuDoc | undefined>(() =>
  GPU_DOCS.find(g => g.id === selectedGpuId.value)
)

const secondaryGpuDoc = computed<GpuDoc | undefined>(() =>
  dualGpuEnabled.value && dualGpuAllowed.value
    ? GPU_DOCS.find(g => g.id === selectedSecondaryGpuId.value)
    : undefined
)

const isUnifiedGpuSelected = computed<boolean>(() => {
  const gpu = primaryGpuDoc.value
  if (gpu) return isAppleOrUnifiedGpu(gpu)
  return isUnifiedContext(parsedRig.value)
})

const displayWatts = computed(() =>
  Math.round(sanitizeNumber(estimatedWatts.value, derivedTelemetry.value?.estimatedWatts ?? 250, 1))
)

const rigUsesAtxPsu = computed(() =>
  usesAtxPsu({
    category: activeCategory.value,
    mode: mode.value,
    isCustom: true,
    dualGpuEnabled: Boolean(dualGpuEnabled.value && dualGpuAllowed.value)
  })
)

function isUnifiedContext(res: ParsedRigResult | null): boolean {
  if (
    activeCategory.value === 'laptop' ||
    activeCategory.value === 'pc' ||
    activeCategory.value === 'workstation'
  ) {
    return selectedCpuDoc.value?.topology === 'unified'
  }
  return Boolean(
    mode.value === 'unified' ||
    res?.matchedCpu?.topology === 'unified' ||
    res?.matchedRam?.unified ||
    res?.matchedGpu?.memoryType === 'UNIFIED' ||
    res?.matchedGpu?.unified
  )
}

function computeDualGpuVramBandwidth(
  gpu1: GpuDoc | undefined,
  gpu2: GpuDoc | undefined,
  fallbackBw: number
): number {
  const baseBw = sanitizeNumber(gpu1?.bandwidthGBs, fallbackBw, 0)
  if (!gpu1 || !gpu2) return baseBw
  const secondBw = sanitizeNumber(gpu2.bandwidthGBs, baseBw, 0)
  return Number((Math.max(baseBw, secondBw) * 1.15).toFixed(1))
}

function applyCascadeConstraints(options?: { keepUserValues?: boolean }) {
  const keep = Boolean(options?.keepUserValues)
  const cpu = selectedCpuDoc.value

  const gpus = compatibleGpus.value
  if (gpus.length && (!selectedGpuId.value || !gpus.some(g => g.id === selectedGpuId.value))) {
    selectedGpuId.value = isPartsLocked.value ? '' : gpus[0].id
  } else if (!gpus.length) {
    selectedGpuId.value = ''
  }

  if (!dualGpuAllowed.value) {
    dualGpuEnabled.value = false
    selectedSecondaryGpuId.value = ''
  } else if (dualGpuEnabled.value) {
    const validSecondary =
      gpus.find(g => g.id === selectedSecondaryGpuId.value) ??
      gpus.find(g => g.id === selectedGpuId.value) ??
      gpus[0]
    selectedSecondaryGpuId.value = validSecondary?.id ?? ''
  }

  const profiles = compatibleRamProfiles.value
  if (profiles.length) {
    const validProfile = profiles.find(p => p.id === selectedRamProfileId.value) ?? profiles[0]
    selectedRamProfileId.value = validProfile.id

    const opts = compatibleRamOptions.value
    const safeDefaultMt = opts.defaultMtPerSec ?? validProfile.defaultMtPerSec ?? 5600
    if (isRamLocked.value) {
      ramMtPerSec.value = resolveSafeRamSpeed(opts.mtPerSecOptions, ramMtPerSec.value, safeDefaultMt)
      ddr5MtPerSec.value = ramMtPerSec.value
      ramKitLabel.value = `${ramCapacityGb.value}GB ${validProfile.memoryType}-${ramMtPerSec.value}`
    } else if (allowEdgeRamSelection.value) {
      ramMtPerSec.value = resolveSafeRamSpeed(opts.mtPerSecOptions, ramMtPerSec.value, safeDefaultMt)
      ramCapacityGb.value = pickClosestOption(
        opts.capacitiesGb,
        ramCapacityGb.value,
        opts.defaultCapacityGb
      )
      ramGb.value = ramCapacityGb.value
      ddr5MtPerSec.value = ramMtPerSec.value
      ramKitLabel.value = `${ramCapacityGb.value}GB ${validProfile.memoryType}-${ramMtPerSec.value}`
    } else if (keep) {
      ramMtPerSec.value = resolveSafeRamSpeed(opts.mtPerSecOptions, ramMtPerSec.value, safeDefaultMt)
      ramCapacityGb.value = Math.max(
        MIN_RAM_CAPACITY_GB,
        pickClosestOption(opts.capacitiesGb, ramCapacityGb.value, opts.defaultCapacityGb)
      )
      ddr5MtPerSec.value = ramMtPerSec.value
      ramKitLabel.value = `${ramCapacityGb.value}GB ${validProfile.memoryType}-${ramMtPerSec.value}`
    } else {
      ramMtPerSec.value = resolveSafeRamSpeed(opts.mtPerSecOptions, safeDefaultMt, safeDefaultMt)
      ramCapacityGb.value = Math.max(MIN_RAM_CAPACITY_GB, opts.defaultCapacityGb)
      ddr5MtPerSec.value = ramMtPerSec.value
      ramKitLabel.value = `${ramCapacityGb.value}GB ${validProfile.memoryType}-${ramMtPerSec.value}`
    }
  } else {
    selectedRamProfileId.value = ''
    if (!isRamLocked.value) {
      ramCapacityGb.value = Math.max(minRamCapacity.value, ramCapacityGb.value)
    }
  }

  if (cpu?.channelsMax) {
    ramChannels.value = Math.min(ramChannels.value || cpu.channelsMax, cpu.channelsMax)
  }
}

function applyDefaultSetup(setupId: string, variantId?: string) {
  const effectiveSetupId =
    setupId ||
    (activeCategory.value === 'mini'
      ? (availableDefaultSetups.value[0]?.definition.id ?? '')
      : '')

  selectedDefaultSetupId.value = effectiveSetupId
  const baseItem = availableDefaultSetups.value.find(
    entry => entry.definition.id === effectiveSetupId
  )
  if (!baseItem) {
    selectedVariantId.value = ''
    isPartsLocked.value = false
    editableFields.value = []
    presetVariants.value = []
    allowEdgeRamSelection.value = false
    edgeRamCapacityOptions.value = []
    return
  }

  const chosenVariantId = variantId ?? baseItem.variants[0]?.id ?? ''
  selectedVariantId.value = chosenVariantId
  const item = chosenVariantId
    ? applyPresetVariant(baseItem, { variantId: chosenVariantId })
    : baseItem

  const def = item.definition
  activeCategory.value = def.category
  isPartsLocked.value = item.locked
  editableFields.value = item.editableFields
  presetVariants.value = item.variants
  allowEdgeRamSelection.value = item.allowRamVariantSelection
  edgeRamCapacityOptions.value = item.ramCapacityOptions
  conflictPreset.value = null

  selectedCpuId.value = def.cpuId && CPU_DOCS.some(c => c.id === def.cpuId) ? def.cpuId : ''
  selectedGpuId.value = def.gpuId && GPU_DOCS.some(g => g.id === def.gpuId) ? def.gpuId : ''
  dualGpuEnabled.value = false
  selectedSecondaryGpuId.value = ''

  const matchedRam = def.ramId ? RAM_DOCS.find(r => r.id === def.ramId) : undefined
  selectedRamProfileId.value = matchedRam?.id ?? compatibleRamProfiles.value[0]?.id ?? ''
  ramCapacityGb.value = Math.max(1, def.ramGb)
  ramMtPerSec.value = def.mtPerSec ?? matchedRam?.defaultMtPerSec ?? 6400
  ddr5MtPerSec.value = ramMtPerSec.value
  ramKitLabel.value = `${ramCapacityGb.value}GB ${matchedRam?.memoryType ?? 'LPDDR5'}-${ramMtPerSec.value}`

  name.value = def.name
  mode.value = def.mode
  vramGb.value = item.profile.vramGb
  vramBandwidthGBs.value = item.profile.vramBandwidthGBs
  ramGb.value = item.profile.ramGb
  ramBandwidthGBs.value = item.profile.ramBandwidthGBs
  estimatedWatts.value = item.profile.estimatedWatts

  manualOverrides.value = {
    name: true,
    mode: true,
    vramGb: item.locked || !def.gpuId,
    vramBandwidthGBs: item.locked || !def.gpuId,
    ramGb: isRamLocked.value,
    ramBandwidthGBs: item.locked,
    ddr5MtPerSec: item.locked,
    estimatedWatts: true
  }

  const res = parseAndResolveRig(def.name)
  res.category = def.category
  res.matchedCpu = CPU_DOCS.find(c => c.id === selectedCpuId.value)
  res.matchedGpu = GPU_DOCS.find(g => g.id === selectedGpuId.value)
  res.matchedRam = matchedRam
  res.ramGb = ramCapacityGb.value
  parsedRig.value = res
}

function syncFromResult(
  res: ParsedRigResult,
  resetOverrides = false,
  options?: { preserveRamSelection?: boolean }
) {
  const preserveRam = Boolean(options?.preserveRamSelection)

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
  if (res.matchedCpu) {
    activeCategory.value = inferCategoryFromCpu(res.matchedCpu)
    selectedCpuId.value = res.matchedCpu.id
  }
  selectedGpuId.value = res.matchedGpu?.id ?? ''
  if (res.matchedSecondaryGpu?.id) {
    dualGpuEnabled.value = true
    selectedSecondaryGpuId.value = res.matchedSecondaryGpu.id
  }

  if (!preserveRam) {
    applyCascadeConstraints({ keepUserValues: false })

    const profile = selectedRamProfile.value
    if (res.matchedRam) {
      if (res.matchedRam.defaultMtPerSec && !manualOverrides.value.ddr5MtPerSec) {
        ramMtPerSec.value = resolveSafeRamSpeed(
          compatibleRamOptions.value.mtPerSecOptions,
          res.matchedRam.defaultMtPerSec,
          res.matchedRam.defaultMtPerSec
        )
        ddr5MtPerSec.value = ramMtPerSec.value
      }
    } else if (res.ramGb) {
      const validCaps = compatibleRamOptions.value.capacitiesGb
      const clampedCap = validCaps.includes(res.ramGb)
        ? res.ramGb
        : Math.max(minRamCapacity.value, compatibleRamOptions.value.defaultCapacityGb)
      ramCapacityGb.value = clampedCap
    }

    if (profile) {
      ramKitLabel.value = `${ramCapacityGb.value}GB ${profile.memoryType}-${ramMtPerSec.value}`
    }
  }

  const effectiveMode = manualOverrides.value.mode
    ? mode.value
    : isUnifiedContext(res)
      ? 'unified'
      : activeCategory.value === 'laptop'
        ? 'hybrid-offload'
        : undefined

  const activeSecondaryGpu = secondaryGpuDoc.value ?? null

  const telemetry = deriveTelemetryFromRig(res, {
    ddr5MtPerSec: sanitizeNumber(ddr5MtPerSec.value, 5600, 800),
    ramChannels: sanitizeNumber(ramChannels.value, 2, 1),
    ramCapacityGb: ramCapacityGb.value,
    manualMode: effectiveMode,
    secondaryGpu: activeSecondaryGpu
  })
  derivedTelemetry.value = telemetry

  const gpu1 = primaryGpuDoc.value
  const resolvedVramGb = gpu1
    ? gpu1.vramGb + (activeSecondaryGpu ? activeSecondaryGpu.vramGb : 0)
    : sanitizeNumber(telemetry.vramGb, 0, 0)

  const resolvedVramBw = activeSecondaryGpu
    ? computeDualGpuVramBandwidth(gpu1, activeSecondaryGpu, telemetry.vramBandwidthGBs)
    : sanitizeNumber(gpu1?.bandwidthGBs, telemetry.vramBandwidthGBs, 0)

  const resolvedRamGb = allowEdgeRamSelection.value || activeCategory.value === 'mini'
    ? Math.max(1, sanitizeNumber(ramCapacityGb.value, ramGb.value, 1))
    : isPartsLocked.value
      ? Math.max(1, ramGb.value)
      : Math.max(
          MIN_RAM_CAPACITY_GB,
          sanitizeNumber(ramCapacityGb.value || telemetry.ramGb, 32, MIN_RAM_CAPACITY_GB)
        )
  const resolvedRamBw = sanitizeNumber(telemetry.ramBandwidthGBs, 89.6, 1)

  if (!manualOverrides.value.name) name.value = telemetry.name
  if (!manualOverrides.value.mode) mode.value = effectiveMode ?? telemetry.mode
  if (!manualOverrides.value.vramGb) vramGb.value = resolvedVramGb
  if (!manualOverrides.value.vramBandwidthGBs) vramBandwidthGBs.value = resolvedVramBw
  if (!manualOverrides.value.ramGb) ramGb.value = resolvedRamGb
  if (!manualOverrides.value.ramBandwidthGBs) ramBandwidthGBs.value = resolvedRamBw
  if (!manualOverrides.value.estimatedWatts) {
    estimatedWatts.value = sanitizeNumber(telemetry.estimatedWatts, 250, 1)
  }
}

function selectCategory(cat: RigCategory) {
  if (activeCategory.value === cat) return
  activeCategory.value = cat
  selectedDefaultSetupId.value = ''
  selectedVariantId.value = ''
  isPartsLocked.value = false
  editableFields.value = []
  presetVariants.value = []
  allowEdgeRamSelection.value = false
  edgeRamCapacityOptions.value = []

  if (cat === 'mini') {
    const firstMini = getDefaultSetupsByCategory('mini')[0]
    if (firstMini) {
      applyDefaultSetup(firstMini.definition.id)
      return
    }
  }

  if ((cat === 'laptop' || cat === 'pc' || cat === 'workstation') && mode.value === 'unified') {
    mode.value = cat === 'laptop' ? 'hybrid-offload' : 'dedicated'
    manualOverrides.value.mode = false
  }

  const cpusInCat = CPU_DOCS.filter(c => !c.categories?.length || c.categories.includes(cat))
  if (!cpusInCat.some(c => c.id === selectedCpuId.value)) {
    selectedCpuId.value = cpusInCat[0]?.id ?? ''
  }

  const currentGpu = GPU_DOCS.find(g => g.id === selectedGpuId.value)
  if (
    currentGpu &&
    (cat === 'laptop' || cat === 'pc' || cat === 'workstation') &&
    isAppleOrUnifiedGpu(currentGpu)
  ) {
    selectedGpuId.value = ''
  }

  if (cat !== 'pc' && cat !== 'workstation') {
    dualGpuEnabled.value = false
    selectedSecondaryGpuId.value = ''
  }

  manualOverrides.value.estimatedWatts = false
  manualOverrides.value.vramGb = false
  manualOverrides.value.vramBandwidthGBs = false
  manualOverrides.value.ramBandwidthGBs = false
  onSlotChange()
}

function onToggleDualGpu() {
  if (!dualGpuAllowed.value) {
    dualGpuEnabled.value = false
    selectedSecondaryGpuId.value = ''
  } else if (dualGpuEnabled.value && !selectedSecondaryGpuId.value) {
    selectedSecondaryGpuId.value = selectedGpuId.value || compatibleGpus.value[0]?.id || ''
  }
  manualOverrides.value.estimatedWatts = false
  manualOverrides.value.vramGb = false
  manualOverrides.value.vramBandwidthGBs = false
  onSlotChange()
}

function onRamSelectionChange() {
  const profile = selectedRamProfile.value
  const opts = compatibleRamOptions.value
  if (profile) {
    if (!isRamLocked.value) {
      ramMtPerSec.value = resolveSafeRamSpeed(
        opts.mtPerSecOptions,
        ramMtPerSec.value,
        opts.defaultMtPerSec ?? profile.defaultMtPerSec ?? 5600
      )
    }
    ramCapacityGb.value = Math.max(
      minRamCapacity.value,
      pickClosestOption(opts.capacitiesGb, ramCapacityGb.value, opts.defaultCapacityGb)
    )
    ramGb.value = ramCapacityGb.value
    ddr5MtPerSec.value = ramMtPerSec.value
    ramKitLabel.value = `${ramCapacityGb.value}GB ${profile.memoryType}-${ramMtPerSec.value}`
  }
  manualOverrides.value.ddr5MtPerSec = true
  manualOverrides.value.ramGb = allowEdgeRamSelection.value
  recalculateRamBandwidth(true)
}

function hydrateFromPreset(preset: CustomPresetRecord) {
  const fallbackTelemetry = deriveTelemetryFromRig(parseAndResolveRig(preset.name || 'Custom Rig'))

  editingId.value = preset.isCustom ? preset.id : null
  selectedDefaultSetupId.value = ''
  selectedVariantId.value = ''
  isPartsLocked.value = false
  editableFields.value = []
  presetVariants.value = []
  allowEdgeRamSelection.value = false
  edgeRamCapacityOptions.value = []
  name.value = preset.name || fallbackTelemetry.name

  const d = preset.draft
  const matchedCpu = CPU_DOCS.find(c => c.id === (d?.cpuId ?? ''))
  const resolvedCategory = d?.category ?? preset.category ?? inferCategoryFromCpu(matchedCpu)
  activeCategory.value = resolvedCategory

  const rawMode = preset.mode ?? fallbackTelemetry.mode
  mode.value =
    (resolvedCategory === 'laptop' ||
      resolvedCategory === 'pc' ||
      resolvedCategory === 'workstation') &&
    rawMode === 'unified' &&
    matchedCpu?.topology !== 'unified'
      ? resolvedCategory === 'laptop'
        ? 'hybrid-offload'
        : 'dedicated'
      : rawMode

  vramGb.value = sanitizeNumber(preset.vramGb, fallbackTelemetry.vramGb, 0)
  vramBandwidthGBs.value = sanitizeNumber(preset.vramBandwidthGBs, fallbackTelemetry.vramBandwidthGBs, 0)
  ramGb.value = Math.max(1, sanitizeNumber(preset.ramGb, fallbackTelemetry.ramGb, 1))
  ramBandwidthGBs.value = sanitizeNumber(preset.ramBandwidthGBs, fallbackTelemetry.ramBandwidthGBs, 1)

  const hasValidWatts =
    typeof preset.estimatedWatts === 'number' &&
    Number.isFinite(preset.estimatedWatts) &&
    preset.estimatedWatts > 0
  estimatedWatts.value = hasValidWatts
    ? Math.round(preset.estimatedWatts)
    : fallbackTelemetry.estimatedWatts

  rigInput.value = d?.rawInput || preset.name
  selectedCpuId.value = d?.cpuId ?? ''
  selectedGpuId.value = d?.gpuId ?? ''

  const matchedDefault = getDefaultSetupsByCategory(activeCategory.value).find(
    item =>
      item.definition.name === preset.name ||
      item.definition.id === preset.id ||
      (item.definition.mode === 'cpu-only' &&
        preset.mode === 'cpu-only' &&
        /raspberry|rpi/i.test(preset.name))
  )

  let activeVariantDef: PresetVariantDefinition | undefined

  if (matchedDefault) {
    selectedDefaultSetupId.value = matchedDefault.definition.id
    isPartsLocked.value = matchedDefault.locked
    editableFields.value = matchedDefault.editableFields
    presetVariants.value = matchedDefault.variants
    const restoredVariantId =
      preset.activeVariantId && matchedDefault.variants.some(v => v.id === preset.activeVariantId)
        ? preset.activeVariantId
        : matchedDefault.variants[0]?.id ?? ''
    selectedVariantId.value = restoredVariantId
    allowEdgeRamSelection.value = matchedDefault.allowRamVariantSelection
    edgeRamCapacityOptions.value = matchedDefault.ramCapacityOptions

    const resolvedVariant = restoredVariantId
      ? applyPresetVariant(matchedDefault, { variantId: restoredVariantId })
      : matchedDefault
    activeVariantDef = resolvedVariant.variants.find(v => v.id === restoredVariantId)

    if (activeVariantDef) {
      ramCapacityGb.value = Math.max(1, activeVariantDef.ramGb)
      ramGb.value = ramCapacityGb.value
      if (activeVariantDef.mtPerSec) {
        ramMtPerSec.value = activeVariantDef.mtPerSec
        ddr5MtPerSec.value = activeVariantDef.mtPerSec
      }
      if (typeof activeVariantDef.watts === 'number' && activeVariantDef.watts > 0) {
        estimatedWatts.value = Math.round(activeVariantDef.watts)
      }
      ramBandwidthGBs.value = sanitizeNumber(
        resolvedVariant.profile.ramBandwidthGBs,
        ramBandwidthGBs.value,
        1
      )
    }
  }

  const savedSecondaryId = preset.dualGpu?.secondaryGpuId ?? d?.secondaryGpuId ?? ''
  const wantsDualGpu = Boolean(preset.dualGpu?.enabled || d?.dualGpuEnabled)
  dualGpuEnabled.value = wantsDualGpu && Boolean(savedSecondaryId)
  selectedSecondaryGpuId.value = dualGpuEnabled.value ? savedSecondaryId : ''

  if (!activeVariantDef) {
    ramCapacityGb.value = Math.max(1, sanitizeNumber(d?.ramCapacityGb, ramGb.value, 1))
    ddr5MtPerSec.value = sanitizeNumber(d?.ddr5MtPerSec, 5600, 800)
    ramMtPerSec.value = ddr5MtPerSec.value
  }
  ramKitLabel.value = d?.ramKitLabel ?? `${ramCapacityGb.value}GB DDR5`
  ramChannels.value = sanitizeNumber(d?.ramChannels, 2, 1)

  const matchedRam =
    (d?.ramProfileId ? RAM_DOCS.find(r => r.id === d.ramProfileId) : undefined) ??
    findRamDoc(ramKitLabel.value, {
      topology: matchedCpu?.topology ?? (mode.value === 'unified' ? 'unified' : undefined),
      capacityGb: ramCapacityGb.value
    })
  selectedRamProfileId.value = matchedRam?.id ?? compatibleRamProfiles.value[0]?.id ?? ''

  manualOverrides.value = {
    name: true,
    mode: Boolean(matchedDefault),
    vramGb: Boolean(matchedDefault?.locked),
    vramBandwidthGBs: Boolean(matchedDefault?.locked),
    ramGb: Boolean(matchedDefault?.locked && isRamLocked.value),
    ramBandwidthGBs: Boolean(matchedDefault?.locked),
    ddr5MtPerSec: Boolean(matchedDefault?.locked),
    estimatedWatts: Boolean(matchedDefault?.locked)
  }

  applyCascadeConstraints({ keepUserValues: true })

  const res = parseAndResolveRig(rigInput.value)
  res.category = activeCategory.value
  res.matchedCpu = matchedCpu
  res.matchedGpu = GPU_DOCS.find(g => g.id === selectedGpuId.value)
  res.matchedSecondaryGpu =
    dualGpuEnabled.value && dualGpuAllowed.value
      ? GPU_DOCS.find(g => g.id === selectedSecondaryGpuId.value)
      : undefined
  res.matchedRam = matchedRam
  res.ramGb = ramCapacityGb.value
  parsedRig.value = res

  if (matchedDefault?.locked) {
    ramGb.value = ramCapacityGb.value
    return
  }

  const refreshed = deriveTelemetryFromRig(res, {
    ddr5MtPerSec: ddr5MtPerSec.value,
    ramChannels: ramChannels.value,
    ramCapacityGb: ramCapacityGb.value,
    manualMode: mode.value,
    secondaryGpu: res.matchedSecondaryGpu ?? null
  })
  derivedTelemetry.value = refreshed

  const gpu1 = primaryGpuDoc.value
  const activeSecondaryGpu = res.matchedSecondaryGpu ?? null
  if (gpu1) {
    vramGb.value = gpu1.vramGb + (activeSecondaryGpu ? activeSecondaryGpu.vramGb : 0)
    vramBandwidthGBs.value = activeSecondaryGpu
      ? computeDualGpuVramBandwidth(gpu1, activeSecondaryGpu, refreshed.vramBandwidthGBs)
      : sanitizeNumber(gpu1.bandwidthGBs, refreshed.vramBandwidthGBs, 0)
  }
  ramBandwidthGBs.value = sanitizeNumber(refreshed.ramBandwidthGBs, ramBandwidthGBs.value, 1)
  estimatedWatts.value = refreshed.estimatedWatts
}

function runParse(forceResetOverrides = false) {
  selectedDefaultSetupId.value = ''
  selectedVariantId.value = ''
  isPartsLocked.value = false
  editableFields.value = []
  presetVariants.value = []
  allowEdgeRamSelection.value = false
  edgeRamCapacityOptions.value = []
  syncFromResult(parseAndResolveRig(rigInput.value), forceResetOverrides)
}

function onSlotChange() {
  const prevMt = ramMtPerSec.value
  const prevCap = ramCapacityGb.value

  manualOverrides.value.vramGb = false
  manualOverrides.value.vramBandwidthGBs = false
  manualOverrides.value.ramBandwidthGBs = false
  manualOverrides.value.estimatedWatts = false

  applyCascadeConstraints({ keepUserValues: true })

  const cpu = selectedCpuDoc.value
  const gpu = primaryGpuDoc.value
  const secGpu = secondaryGpuDoc.value
  const profile = selectedRamProfile.value
  const opts = compatibleRamOptions.value

  const resolvedMt = resolveSafeRamSpeed(
    opts.mtPerSecOptions,
    prevMt,
    opts.defaultMtPerSec ?? profile?.defaultMtPerSec ?? 5600
  )
  const resolvedCap = Math.max(
    minRamCapacity.value,
    pickClosestOption(opts.capacitiesGb, prevCap, opts.defaultCapacityGb)
  )

  ramMtPerSec.value = resolvedMt
  ddr5MtPerSec.value = resolvedMt
  ramCapacityGb.value = resolvedCap
  if (profile) {
    ramKitLabel.value = `${resolvedCap}GB ${profile.memoryType}-${resolvedMt}`
  }

  const summary = [
    cpu?.name,
    gpu ? `${gpu.name} ${gpu.vramGb}GB` : undefined,
    secGpu ? `2x ${secGpu.name}` : undefined,
    profile ? `${resolvedCap}GB ${profile.memoryType}-${resolvedMt}` : ramKitLabel.value
  ]
    .filter(Boolean)
    .join(' · ')

  const res = parseAndResolveRig(summary || rigInput.value)
  res.category = activeCategory.value
  res.matchedCpu = cpu
  res.matchedGpu = gpu
  res.matchedSecondaryGpu = secGpu
  res.matchedRam = profile
  res.ramGb = resolvedCap
  parsedRig.value = res

  syncFromResult(res, false, { preserveRamSelection: true })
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
    ramCapacityGb: ramCapacityGb.value,
    manualMode: manualOverrides.value.mode ? mode.value : undefined,
    secondaryGpu: secondaryGpuDoc.value ?? null
  })
  derivedTelemetry.value = telemetry

  const formulaBw = Number(((safeMt * 8 * safeCh) / 1000).toFixed(1))
  const isUnified = mode.value === 'unified' || telemetry.mode === 'unified'
  const alignedFormulaBw = isUnified
    ? Math.max(sanitizeNumber(vramBandwidthGBs.value, 0, 0), formulaBw)
    : formulaBw
  const resolvedRamBw = forceFromFormula ? alignedFormulaBw : telemetry.ramBandwidthGBs

  if (!manualOverrides.value.ramBandwidthGBs || forceFromFormula) {
    ramBandwidthGBs.value = sanitizeNumber(resolvedRamBw, alignedFormulaBw, 1)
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
      ramChannels: sanitizeNumber(ramChannels.value, 2, 1),
      ramCapacityGb: ramCapacityGb.value,
      secondaryGpu: secondaryGpuDoc.value ?? null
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
  const activeSecondaryGpu =
    dualGpuAllowed.value && dualGpuEnabled.value ? secondaryGpuDoc.value : undefined

  const fallbackTelemetry = deriveTelemetryFromRig(base, {
    ddr5MtPerSec: sanitizeNumber(ddr5MtPerSec.value, 5600, 800),
    ramChannels: sanitizeNumber(ramChannels.value, 2, 1),
    ramCapacityGb: ramCapacityGb.value,
    manualMode: mode.value,
    secondaryGpu: activeSecondaryGpu ?? null
  })
  const cleanName = name.value.trim() || fallbackTelemetry.name || 'Custom Rig'

  const gpu1 = primaryGpuDoc.value
  const computedVramGb = gpu1
    ? gpu1.vramGb + (activeSecondaryGpu ? activeSecondaryGpu.vramGb : 0)
    : sanitizeNumber(vramGb.value, fallbackTelemetry.vramGb, 0)

  const safeVramGb = manualOverrides.value.vramGb
    ? sanitizeNumber(vramGb.value, computedVramGb, 0)
    : computedVramGb

  const computedVramBw = activeSecondaryGpu
    ? computeDualGpuVramBandwidth(gpu1, activeSecondaryGpu, fallbackTelemetry.vramBandwidthGBs)
    : sanitizeNumber(gpu1?.bandwidthGBs, fallbackTelemetry.vramBandwidthGBs, 0)

  const safeVramBw = manualOverrides.value.vramBandwidthGBs
    ? sanitizeNumber(vramBandwidthGBs.value, computedVramBw, 0)
    : computedVramBw

  const minRam = allowEdgeRamSelection.value || isPartsLocked.value || activeCategory.value === 'mini'
    ? 1
    : MIN_RAM_CAPACITY_GB
  const variantRamGb = isVariantRamLocked.value ? activePresetVariant.value?.ramGb : undefined
  const safeRamGb = Math.max(
    minRam,
    sanitizeNumber(
      variantRamGb ?? (ramCapacityGb.value || ramGb.value),
      fallbackTelemetry.ramGb,
      minRam
    )
  )
  const safeRamBw =
    mode.value === 'unified'
      ? Math.max(sanitizeNumber(ramBandwidthGBs.value, fallbackTelemetry.ramBandwidthGBs, 1), safeVramBw)
      : sanitizeNumber(ramBandwidthGBs.value, fallbackTelemetry.ramBandwidthGBs, 1)

  const safeWatts = Math.round(
    manualOverrides.value.estimatedWatts
      ? sanitizeNumber(estimatedWatts.value, fallbackTelemetry.estimatedWatts, 1)
      : fallbackTelemetry.estimatedWatts
  )

  const profile = selectedRamProfile.value
  const safeMt = sanitizeNumber(ramMtPerSec.value, 5600, 800)
  const resolvedLabel = profile
    ? `${safeRamGb}GB ${profile.memoryType}-${safeMt}`
    : ramKitLabel.value

  const builtProfile = buildHardwareProfileFromRig(base, {
    vramGb: safeVramGb,
    vramBandwidthGBs: safeVramBw,
    ramGb: safeRamGb,
    ramBandwidthGBs: safeRamBw,
    tdpWatts: safeWatts,
    category: activeCategory.value,
    secondaryGpu: activeSecondaryGpu
  })

  const defaultEntry = activeDefaultSetup.value

  return {
    ...builtProfile,
    id: targetId,
    name: cleanName,
    category: activeCategory.value,
    mode: mode.value,
    activeVariantId: selectedVariantId.value || undefined,
    hint: activePresetHint.value ?? defaultEntry?.profile.hint,
    dualGpu: builtProfile.dualGpu,
    isCustom: true,
    components: {
      cpu:
        selectedCpuDoc.value?.name ||
        defaultEntry?.cpuName ||
        defaultEntry?.profile.components?.cpu ||
        base.matchedCpu?.name,
      gpu:
        gpu1?.name ||
        defaultEntry?.gpuName ||
        defaultEntry?.profile.components?.gpu ||
        base.matchedGpu?.name,
      ramType: profile ? `${profile.memoryType}-${safeMt} MT/s` : resolvedLabel,
      ramGb: safeRamGb
    },
    draft: {
      rawInput: rigInput.value,
      category: activeCategory.value,
      cpuId: selectedCpuId.value || undefined,
      gpuId: selectedGpuId.value || undefined,
      dualGpuEnabled: Boolean(activeSecondaryGpu),
      secondaryGpuId: activeSecondaryGpu?.id,
      ramProfileId: profile?.id,
      ramKitLabel: resolvedLabel,
      ramCapacityGb: safeRamGb,
      ddr5MtPerSec: safeMt,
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
  [
    name,
    rigInput,
    activeCategory,
    selectedDefaultSetupId,
    selectedVariantId,
    selectedCpuId,
    selectedGpuId,
    dualGpuEnabled,
    selectedSecondaryGpuId,
    selectedRamProfileId,
    ramMtPerSec,
    ramCapacityGb
  ],
  () => {
    if (!props.open || editingId.value) return
    savePresetDraft({
      name: name.value,
      category: activeCategory.value,
      draft: {
        rawInput: rigInput.value,
        category: activeCategory.value,
        cpuId: selectedCpuId.value || undefined,
        gpuId: selectedGpuId.value || undefined,
        dualGpuEnabled: dualGpuEnabled.value,
        secondaryGpuId: dualGpuEnabled.value ? selectedSecondaryGpuId.value || undefined : undefined,
        ramProfileId: selectedRamProfile.value?.id,
        ramKitLabel: `${ramCapacityGb.value}GB ${selectedRamProfile.value?.memoryType ?? 'DDR5'}-${ramMtPerSec.value}`,
        ramCapacityGb: ramCapacityGb.value,
        ddr5MtPerSec: sanitizeNumber(ramMtPerSec.value, 5600, 800),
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
    selectedDefaultSetupId.value = ''
    selectedVariantId.value = ''
    isPartsLocked.value = false
    editableFields.value = []
    presetVariants.value = []
    allowEdgeRamSelection.value = false
    edgeRamCapacityOptions.value = []
    const draft = loadPresetDraft()
    if (draft?.name) {
      name.value = draft.name
      manualOverrides.value.name = true
    }
    if (draft?.draft) {
      rigInput.value = draft.draft.rawInput ?? rigInput.value
      selectedCpuId.value = draft.draft.cpuId ?? ''
      selectedGpuId.value = draft.draft.gpuId ?? ''
      const matchedCpu = CPU_DOCS.find(c => c.id === selectedCpuId.value)
      const draftCategory = draft.draft.category ?? draft.category ?? inferCategoryFromCpu(matchedCpu)
      activeCategory.value = draftCategory

      const savedSecondaryId = draft.draft.secondaryGpuId ?? ''
      const wantsDualGpu = Boolean(draft.draft.dualGpuEnabled)
      dualGpuEnabled.value = wantsDualGpu && Boolean(savedSecondaryId)
      selectedSecondaryGpuId.value = dualGpuEnabled.value ? savedSecondaryId : ''

      const draftMinRam = draftCategory === 'mini' || draft.mode === 'cpu-only' ? 1 : MIN_RAM_CAPACITY_GB
      ramCapacityGb.value = Math.max(
        draftMinRam,
        sanitizeNumber(draft.draft.ramCapacityGb, 32, draftMinRam)
      )
      ramKitLabel.value = draft.draft.ramKitLabel ?? `${ramCapacityGb.value}GB DDR5`
      ddr5MtPerSec.value = sanitizeNumber(draft.draft.ddr5MtPerSec, 5600, 800)
      ramMtPerSec.value = ddr5MtPerSec.value
      ramChannels.value = sanitizeNumber(draft.draft.ramChannels, 2, 1)
      if (draft.draft.ramProfileId) {
        selectedRamProfileId.value = draft.draft.ramProfileId
      }
    }
    if (!parsedRig.value) {
      runParse(false)
    } else {
      applyCascadeConstraints({ keepUserValues: true })
    }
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
              Filtri a cascata su CPU, GPU e RAM (min 16 GB; varianti SKU su Mini PC/Edge); Dual GPU su PC discreti e Workstation.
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

        <div class="mt-3 flex gap-1.5 overflow-x-auto pb-1">
          <button
            v-for="cat in RIG_CATEGORIES"
            :key="cat"
            type="button"
            class="shrink-0 rounded-lg border px-3 py-1.5 text-xs font-medium transition"
            :class="
              activeCategory === cat
                ? 'border-sky-500 bg-sky-500/20 text-sky-200'
                : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:border-slate-700 hover:text-slate-200'
            "
            @click="selectCategory(cat)"
          >
            {{ CATEGORY_LABELS[cat] }}
          </button>
        </div>

        <div
          v-if="availableDefaultSetups.length"
          class="mt-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <label class="flex flex-1 flex-col gap-1 text-xs font-medium text-slate-300 sm:flex-row sm:items-center sm:gap-3">
              <span class="shrink-0">Default setup</span>
              <select
                v-model="selectedDefaultSetupId"
                class="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-sm text-sky-300 focus:border-sky-500 focus:outline-none"
                @wheel.prevent="onSelectWheel($event, defaultSetupWheelOptions, selectedDefaultSetupId, (val) => { selectedDefaultSetupId = String(val); applyDefaultSetup(selectedDefaultSetupId) })"
                @change="applyDefaultSetup(selectedDefaultSetupId)"
              >
                <option v-if="activeCategory !== 'mini'" value="">Personalizzato (seleziona componenti)</option>
                <option
                  v-for="item in availableDefaultSetups"
                  :key="item.definition.id"
                  :value="item.definition.id"
                >
                  {{ item.definition.name }}
                </option>
              </select>
            </label>
            <span
              v-if="allowEdgeRamSelection"
              class="rounded bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300"
            >
              RAM editabile (Edge)
            </span>
            <span
              v-else-if="isPartsLocked"
              class="rounded bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300"
            >
              Vincolato a JSON
            </span>
          </div>

          <div v-if="canEditVariant" class="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-300">
            <span class="text-slate-400">Variante SKU:</span>
            <select
              v-model="selectedVariantId"
              class="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-sky-300 focus:border-sky-500 focus:outline-none"
              @wheel.prevent="onSelectWheel($event, presetVariants.map(v => v.id), selectedVariantId, (val) => { selectedVariantId = String(val); applyDefaultSetup(selectedDefaultSetupId, selectedVariantId) }, !canEditVariant)"
              @change="applyDefaultSetup(selectedDefaultSetupId, selectedVariantId)"
            >
              <option v-for="v in presetVariants" :key="v.id" :value="v.id">
                {{ v.hint ? `${v.label} — ${v.hint}` : v.label }}
              </option>
            </select>
          </div>

          <div
            v-if="activePresetHint || activeDefaultSetup?.definition.note"
            class="mt-1.5 space-y-1 text-[11px]"
          >
            <p v-if="activePresetHint" class="text-sky-300/90">
              SKU attivo: {{ activePresetHint }}
            </p>
            <p v-if="activeDefaultSetup?.definition.note" class="text-slate-400">
              {{ activeDefaultSetup.definition.note }}
            </p>
          </div>
        </div>

        <div class="mt-3">
          <label class="block text-xs font-medium text-slate-300">
            Nome configurazione (univoco)
            <input
              v-model="name"
              type="text"
              placeholder='es. "PC Spec 2025 Intel" o "Mac Studio M4 Max"'
              class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white focus:border-sky-500 focus:outline-none"
              @input="manualOverrides.name = true; conflictPreset = null"
            >
          </label>
        </div>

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

        <div class="mt-4 divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-950/60 text-sm">
          <div class="grid grid-cols-[68px_26px_1fr_auto] items-center gap-2 px-3 py-2">
            <span class="text-xs font-semibold text-slate-400">CPU</span>
            <button
              type="button"
              :disabled="isPartsLocked || isCpuSingleOption"
              class="text-slate-500 hover:text-rose-400 disabled:cursor-not-allowed disabled:opacity-30"
              @click="selectedCpuId = ''; onSlotChange()"
            >
              ✕
            </button>
            <select
              v-model="selectedCpuId"
              :disabled="isPartsLocked || isCpuSingleOption"
              :title="isPartsLocked ? 'Configurazione bloccata dal preset' : isCpuSingleOption ? 'CPU unica per questa configurazione' : undefined"
              class="rounded border border-slate-800 bg-slate-900 px-2 py-1 text-sky-300"
              :class="lockedSelectClass"
              @wheel.prevent="onSelectWheel($event, filteredCpus.map(c => c.id), selectedCpuId, (val) => { selectedCpuId = String(val); onSlotChange() }, isPartsLocked || isCpuSingleOption)"
              @change="onSlotChange"
            >
              <option v-if="!selectedCpuId" value="">{{ activeDefaultCpuLabel }}</option>
              <option v-for="c in filteredCpus" :key="c.id" :value="c.id">{{ c.name }}</option>
            </select>
            <div class="flex items-center gap-1.5">
              <span
                class="rounded px-1.5 py-0.5 text-[10px] font-medium"
                :class="
                  rigUsesAtxPsu
                    ? 'bg-amber-500/15 text-amber-300'
                    : 'bg-slate-800 text-slate-400'
                "
                :title="rigUsesAtxPsu ? 'Applica efficienza PSU ATX 80+' : 'Alimentazione integrata / DC (no PSU ATX)'"
              >
                {{ rigUsesAtxPsu ? 'ATX' : 'DC' }}
              </span>
              <span
                class="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300"
                :title="`Totale rig stimato: ${displayWatts}W`"
              >
                {{ selectedCpuWatts !== null ? `${selectedCpuWatts}W` : `${displayWatts}W` }}
              </span>
            </div>
          </div>

          <div class="grid grid-cols-[68px_26px_1fr_auto] items-center gap-2 px-3 py-2">
            <span class="text-xs font-semibold text-slate-400">GPU</span>
            <button
              type="button"
              :disabled="isPartsLocked || isGpuSingleOption"
              class="text-slate-500 hover:text-rose-400 disabled:cursor-not-allowed disabled:opacity-30"
              @click="selectedGpuId = ''; onSlotChange()"
            >
              ✕
            </button>
            <select
              v-model="selectedGpuId"
              :disabled="isPartsLocked || isGpuSingleOption"
              :title="isPartsLocked ? 'Configurazione bloccata dal preset' : isGpuSingleOption ? 'GPU unica per questa configurazione' : undefined"
              class="rounded border border-slate-800 bg-slate-900 px-2 py-1 text-sky-300"
              :class="lockedSelectClass"
              @wheel.prevent="onSelectWheel($event, compatibleGpus.map(g => g.id), selectedGpuId, (val) => { selectedGpuId = String(val); onSlotChange() }, isPartsLocked || isGpuSingleOption)"
              @change="onSlotChange"
            >
              <option v-if="!selectedGpuId" value="">{{ activeDefaultGpuLabel }}</option>
              <option v-for="g in compatibleGpus" :key="g.id" :value="g.id">
                {{ formatGpuOptionLabel(g) }}
              </option>
            </select>
            <span class="rounded bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-300">
              {{ isUnifiedGpuSelected ? 'Unificata' : `${vramGb}GB` }} · {{ vramBandwidthGBs }} GB/s
            </span>
          </div>

          <div v-if="activeCategory === 'pc' || activeCategory === 'workstation'" class="space-y-2 px-3 py-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <label class="flex items-center gap-2 text-xs font-medium text-slate-200">
                <input
                  v-model="dualGpuEnabled"
                  type="checkbox"
                  :disabled="!dualGpuAllowed || isPartsLocked"
                  class="rounded border-slate-700 bg-slate-900 text-sky-500 disabled:opacity-40"
                  @change="onToggleDualGpu"
                >
                <span>Dual GPU</span>
              </label>
              <span v-if="!dualGpuAllowed" class="text-[11px] text-slate-500">
                Non disponibile per SoC unificato
              </span>
              <span v-else-if="isSharedLaneMultiGpuWarning" class="text-[11px] text-amber-300">
                Lane condivise / possibile bottleneck su multi-GPU
              </span>
            </div>

            <div v-if="dualGpuEnabled && dualGpuAllowed" class="grid grid-cols-[68px_26px_1fr_auto] items-center gap-2">
              <span class="text-xs font-semibold text-slate-400">GPU 2</span>
              <button
                type="button"
                class="text-slate-500 hover:text-rose-400"
                @click="dualGpuEnabled = false; selectedSecondaryGpuId = ''; onToggleDualGpu()"
              >
                ✕
              </button>
              <select
                v-model="selectedSecondaryGpuId"
                class="rounded border border-slate-800 bg-slate-900 px-2 py-1 text-sky-300"
                @wheel.prevent="onSelectWheel($event, compatibleGpus.map(g => g.id), selectedSecondaryGpuId, (val) => { selectedSecondaryGpuId = String(val); onSlotChange() }, isPartsLocked)"
                @change="onSlotChange"
              >
                <option v-for="g in compatibleGpus" :key="g.id" :value="g.id">
                  {{ formatGpuOptionLabel(g) }}
                </option>
              </select>
              <span class="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
                {{ secondaryGpuDoc?.tdpWatts ?? 0 }}W
              </span>
            </div>
          </div>

          <div class="grid grid-cols-[68px_26px_1fr_auto] items-center gap-2 px-3 py-2">
            <span class="text-xs font-semibold text-slate-400">RAM</span>
            <button
              type="button"
              :disabled="isRamFullyFixed"
              class="text-slate-500 hover:text-rose-400 disabled:cursor-not-allowed disabled:opacity-30"
              @click="ramCapacityGb = minRamCapacity; onRamSelectionChange()"
            >
              ↺
            </button>
            <div class="grid gap-2 sm:grid-cols-2">
              <select
                v-model.number="ramMtPerSec"
                :disabled="isRamLocked || isRamSpeedSingleOption"
                :title="isVariantRamLocked ? 'Velocità RAM fissata dalla Variante SKU' : isRamLocked ? 'Configurazione bloccata dal preset' : isRamSpeedSingleOption ? 'Velocità RAM fissa per questa architettura' : undefined"
                class="rounded border border-slate-800 bg-slate-900 px-2 py-1 text-sky-300"
                :class="lockedSelectClass"
                @wheel.prevent="onSelectWheel($event, compatibleRamOptions.mtPerSecOptions, ramMtPerSec, (val) => { ramMtPerSec = Number(val); onRamSelectionChange() }, isRamLocked || isRamSpeedSingleOption)"
                @change="onRamSelectionChange"
              >
                <option
                  v-for="mt in compatibleRamOptions.mtPerSecOptions"
                  :key="mt"
                  :value="mt"
                >
                  {{ selectedRamProfile?.memoryType ?? 'RAM' }}-{{ mt }} MT/s
                </option>
              </select>
              <select
                v-model.number="ramCapacityGb"
                :disabled="isRamLocked || isRamSizeSingleOption"
                :title="isVariantRamLocked ? 'Capacità RAM fissata dalla Variante SKU' : isRamLocked ? 'Configurazione bloccata dal preset' : isRamSizeSingleOption ? 'Taglio RAM fisso per questo profilo' : undefined"
                class="rounded border border-slate-800 bg-slate-900 px-2 py-1 text-sky-300"
                :class="lockedSelectClass"
                @wheel.prevent="onSelectWheel($event, compatibleRamOptions.capacitiesGb, ramCapacityGb, (val) => { ramCapacityGb = Number(val); onRamSelectionChange() }, isRamLocked || isRamSizeSingleOption)"
                @change="onRamSelectionChange"
              >
                <option
                  v-for="cap in compatibleRamOptions.capacitiesGb"
                  :key="cap"
                  :value="cap"
                >
                  {{ cap }} GB
                </option>
              </select>
            </div>
            <span class="rounded bg-sky-500/15 px-2 py-0.5 text-[11px] text-sky-300">
              {{ ramCapacityGb }}GB · {{ ramBandwidthGBs }} GB/s
            </span>
          </div>
        </div>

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
                :disabled="isPartsLocked"
                class="mt-1 w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-white"
                :class="lockedSelectClass"
                @wheel.prevent="onSelectWheel($event, ['dedicated', 'hybrid-offload', 'unified', 'cpu-only'], mode, (val) => { mode = String(val) as HardwareProfile['mode']; manualOverrides.mode = true; onSlotChange() }, isPartsLocked)"
                @change="manualOverrides.mode = true; onSlotChange()"
              >
                <option value="dedicated">dedicated</option>
                <option value="hybrid-offload">hybrid-offload</option>
                <option value="unified">unified</option>
                <option value="cpu-only">cpu-only</option>
              </select>
            </label>
            <label>
              Canali RAM
              <select
                v-model.number="ramChannels"
                :disabled="isPartsLocked"
                class="mt-1 w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-white"
                :class="lockedSelectClass"
                @wheel.prevent="onSelectWheel($event, [1, 2, 4, 8, 12, 16], ramChannels, (val) => { ramChannels = Number(val); recalculateRamBandwidth() }, isPartsLocked)"
                @change="recalculateRamBandwidth"
              >
                <option :value="1">1x</option>
                <option :value="2">2x</option>
                <option :value="4">4x</option>
                <option :value="8">8x</option>
                <option :value="12">12x</option>
                <option :value="16">16x</option>
              </select>
            </label>
            <label>
              Load (W)
              <input
                v-model.number="estimatedWatts"
                type="number"
                min="1"
                :disabled="!canEditWatts"
                class="mt-1 w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-white disabled:cursor-not-allowed disabled:opacity-60"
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
                :disabled="isPartsLocked"
                class="mt-1 w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-white disabled:cursor-not-allowed disabled:opacity-60"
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
                :disabled="isPartsLocked"
                class="mt-1 w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-white disabled:cursor-not-allowed disabled:opacity-60"
                @input="manualOverrides.vramBandwidthGBs = true"
                @blur="onNumericBlur('vramBandwidthGBs')"
              >
            </label>
            <div class="flex items-end gap-2">
              <label class="flex-1">
                BW RAM (GB/s)
                <input
                  v-model.number="ramBandwidthGBs"
                  type="number"
                  min="1"
                  step="0.1"
                  :disabled="isPartsLocked"
                  class="mt-1 w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-white disabled:cursor-not-allowed disabled:opacity-60"
                  @input="manualOverrides.ramBandwidthGBs = true"
                  @blur="onNumericBlur('ramBandwidthGBs')"
                >
              </label>
              <button
                type="button"
                :disabled="isPartsLocked"
                class="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] text-slate-200 hover:border-sky-500 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                @click="recalculateRamBandwidth(true)"
              >
                Formula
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