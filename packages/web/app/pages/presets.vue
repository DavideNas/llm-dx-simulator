<script setup lang="ts">
import hardwarePresetsJson from '~/data/hardwarePresets.json'
import type { HardwareProfile } from '~/types/simulator'
import {
  CPU_DOCS,
  MIN_RAM_CAPACITY_GB,
  getCompatibleRamOptions,
  getCompatibleRamProfiles
} from '~/utils/hardwareDb'
import {
  createPresetId,
  saveAndPersistCustomPreset,
  type CustomPresetRecord
} from '~/utils/customPresets'
import {
  buildHardwareProfileFromRig,
  parseAndResolveRig,
  type ParsedRigResult
} from '~/utils/rigResolver'
import { deriveTelemetryFromRig } from '~/utils/rigTelemetry'

function isExcludedPreset(entry: HardwareProfile): boolean {
  const hay = `${entry.id ?? ''} ${entry.name ?? ''}`.toLowerCase()
  return hay.includes('proart')
}

function deduplicatePresets(entries: HardwareProfile[]): HardwareProfile[] {
  const seen = new Set<string>()
  const out: HardwareProfile[] = []
  for (const entry of entries) {
    if (!entry?.id || seen.has(entry.id) || isExcludedPreset(entry)) continue
    seen.add(entry.id)
    out.push(entry)
  }
  return out
}

const presets = deduplicatePresets(hardwarePresetsJson as HardwareProfile[])

const selectedCpuId = ref(CPU_DOCS[0]?.id ?? '')
const selectedRamProfileId = ref('')
const selectedRamMtPerSec = ref(5600)
const selectedRamCapacityGb = ref(32)
const selectedRamSticks = ref(2)

const cpu = computed(() => CPU_DOCS.find(c => c.id === selectedCpuId.value) ?? CPU_DOCS[0])

const compatibleRamProfiles = computed(() =>
  getCompatibleRamProfiles(cpu.value)
)

const activeRamProfile = computed(
  () =>
    compatibleRamProfiles.value.find(p => p.id === selectedRamProfileId.value) ??
    compatibleRamProfiles.value[0]
)

const compatibleRamOptions = computed(() =>
  getCompatibleRamOptions(cpu.value, activeRamProfile.value)
)

watch(
  compatibleRamProfiles,
  (profiles) => {
    if (!profiles.length) {
      selectedRamProfileId.value = ''
      return
    }
    if (!profiles.some(p => p.id === selectedRamProfileId.value)) {
      selectedRamProfileId.value = profiles[0].id
    }
  },
  { immediate: true }
)

watch(
  compatibleRamOptions,
  (opts) => {
    if (!opts.mtPerSecOptions.includes(selectedRamMtPerSec.value)) {
      selectedRamMtPerSec.value = opts.defaultMtPerSec
    }
    if (!opts.capacitiesGb.includes(selectedRamCapacityGb.value)) {
      const candidate = opts.defaultCapacityGb > 0 ? opts.defaultCapacityGb : MIN_RAM_CAPACITY_GB
      selectedRamCapacityGb.value = candidate
    }
  },
  { immediate: true }
)

const compatibility = computed(() => {
  const issues: string[] = []
  const currentCpu = cpu.value
  const currentProfile = activeRamProfile.value

  if (!currentCpu || !currentProfile) {
    issues.push('Nessun profilo RAM compatibile trovato per la CPU selezionata.')
  }

  const activeChannels = Math.max(1, currentCpu?.channelsMax ?? 2)
  const isUnified = Boolean(currentProfile?.unified || currentCpu?.topology === 'unified')

  const stickPenalty =
    !isUnified && selectedRamSticks.value > activeChannels ? 0.78 : 1.0
  const effectiveMt =
    !isUnified && selectedRamSticks.value >= 4
      ? Math.min(selectedRamMtPerSec.value, 5200)
      : selectedRamMtPerSec.value

  const theoreticalBwGBs = Number(((effectiveMt * 8 * activeChannels) / 1000).toFixed(1))
  const matchMultiplier = Number((stickPenalty * (activeChannels >= 6 ? 1.08 : 1.0)).toFixed(2))

  return {
    ok: issues.length === 0,
    issues,
    activeChannels,
    effectiveMt,
    theoreticalBwGBs,
    matchMultiplier
  }
})

function resolveEffectiveRamGb(value: number): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value
  }
  return MIN_RAM_CAPACITY_GB
}

// --- Paste Your Rig ---
const rigInput = ref(
  'ASUS ProArt P16 OLED AMD Ryzen AI 9 HX 370 32GB GeForce RTX 5070 Ti 1TB 16" 4K Touch Windows 11 Pro'
)
const parsedRig = ref<ParsedRigResult | null>(null)
const overrideVramGb = ref(12)
const overrideVramBw = ref(448)
const overrideRamGb = ref(32)
const overrideRamBw = ref(96)
const overrideWatts = ref(160)

function analyzeRig() {
  const res = parseAndResolveRig(rigInput.value)
  parsedRig.value = res

  const telemetry = deriveTelemetryFromRig(res)
  overrideVramGb.value = telemetry.vramGb
  overrideVramBw.value = telemetry.vramBandwidthGBs
  overrideRamGb.value = resolveEffectiveRamGb(telemetry.ramGb)
  overrideRamBw.value = telemetry.ramBandwidthGBs
  overrideWatts.value = telemetry.estimatedWatts
}

async function saveAndSendToLane(lane: 'a' | 'b') {
  const base = parsedRig.value ?? parseAndResolveRig(rigInput.value)
  parsedRig.value = base

  const effectiveRamGb = resolveEffectiveRamGb(overrideRamGb.value)

  const baseProfile = buildHardwareProfileFromRig(base, {
    vramGb: overrideVramGb.value,
    vramBandwidthGBs: overrideVramBw.value,
    ramGb: effectiveRamGb,
    ramBandwidthGBs: overrideRamBw.value,
    tdpWatts: overrideWatts.value
  })

  const record: CustomPresetRecord = {
    ...baseProfile,
    id: createPresetId(baseProfile.name),
    isCustom: true,
    draft: {
      rawInput: rigInput.value,
      cpuId: base.matchedCpu?.id,
      gpuId: base.matchedGpu?.id,
      ramKitLabel: `${effectiveRamGb}GB ${base.matchedRam?.memoryType ?? 'DDR5'}`,
      ddr5MtPerSec: base.matchedRam?.defaultMtPerSec ?? 5600,
      ramChannels: base.matchedCpu?.channelsMax ?? 2
    }
  }

  const saved = saveAndPersistCustomPreset(record, { allowRenameCollision: true }).saved

  await navigateTo({
    path: '/',
    query: { [lane]: saved.id }
  })
}

async function saveBuilderAndSendToLane(lane: 'a' | 'b') {
  const currentCpu = cpu.value
  const currentProfile = activeRamProfile.value
  const effectiveRamGb = resolveEffectiveRamGb(selectedRamCapacityGb.value)
  const isUnified = Boolean(currentProfile?.unified || currentCpu?.topology === 'unified')
  const mode = isUnified ? 'unified' : 'cpu-only'
  const bw = compatibility.value.theoreticalBwGBs
  const estWatts = Math.max(15, currentCpu?.tdpWatts ?? 65)

  const profileName = `${currentCpu?.name ?? 'Custom CPU'} · ${effectiveRamGb}GB ${currentProfile?.memoryType ?? 'RAM'}`
  const record: CustomPresetRecord = {
    id: createPresetId(profileName),
    name: profileName,
    category: isUnified ? 'mini' : 'pc',
    mode,
    vramGb: isUnified ? effectiveRamGb : 0,
    vramBandwidthGBs: isUnified ? bw : 0,
    ramGb: effectiveRamGb,
    ramBandwidthGBs: bw,
    estimatedWatts: estWatts,
    cpuId: currentCpu?.id ?? null,
    gpuId: null,
    ramId: currentProfile?.id ?? null,
    mtPerSec: compatibility.value.effectiveMt,
    isCustom: true,
    components: {
      cpu: currentCpu?.name,
      gpu: isUnified ? 'Integrata / Unificata' : 'Nessuna (CPU/Edge)',
      ramType: currentProfile?.memoryType ?? 'DDR5',
      ramGb: effectiveRamGb
    }
  }

  const saved = saveAndPersistCustomPreset(record, { allowRenameCollision: true }).saved

  await navigateTo({
    path: '/',
    query: { [lane]: saved.id }
  })
}

async function applyToLane(lane: 'a' | 'b', presetId: string) {
  await navigateTo({
    path: '/',
    query: { [lane]: presetId }
  })
}

onMounted(() => {
  analyzeRig()
})
</script>

<template>
  <div class="min-h-screen bg-slate-950 text-slate-100">
    <header class="border-b border-slate-800 bg-slate-900/80">
      <div class="mx-auto flex max-w-7xl items-center justify-between px-4 py-3">
        <div>
          <h1 class="text-lg font-semibold text-white">Presets & Catalogo Hardware</h1>
          <p class="text-xs text-slate-400">Configurazioni pronte, auto-parse da testo e compatibilità CPU ↔ RAM</p>
        </div>
        <NuxtLink
          to="/"
          class="rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm text-slate-200 hover:bg-slate-700"
        >
          Torna a Split A/B
        </NuxtLink>
      </div>
    </header>

    <main class="mx-auto max-w-7xl space-y-8 p-4">
      <!-- Paste Your Rig -->
      <section class="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 class="text-sm font-semibold uppercase tracking-wider text-slate-400">
              Paste Your Rig (Auto-Parse)
            </h2>
            <p class="text-xs text-slate-400">
              Incolla una scheda prodotto o configurazione: estrae CPU, GPU e RAM con verifica esplicita prima del lancio.
            </p>
          </div>
          <button
            type="button"
            class="rounded-md bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400"
            @click="analyzeRig"
          >
            Analizza testo
          </button>
        </div>

        <textarea
          v-model="rigInput"
          rows="3"
          class="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
          placeholder="Es. ASUS ProArt P16 OLED AMD Ryzen AI 9 HX 370 32GB GeForce RTX 5070 Ti 1TB..."
        />

        <div v-if="parsedRig" class="space-y-4">
          <div class="grid gap-3 sm:grid-cols-3">
            <div class="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <div class="flex items-center justify-between text-[11px] text-slate-400">
                <span>CPU</span>
                <span class="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">{{ parsedRig.confidence.cpu }}</span>
              </div>
              <div class="mt-1 text-sm font-medium text-white">
                {{ parsedRig.matchedCpu?.name ?? parsedRig.cpuQuery ?? 'Non rilevata' }}
              </div>
            </div>

            <div class="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <div class="flex items-center justify-between text-[11px] text-slate-400">
                <span>GPU</span>
                <span class="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">{{ parsedRig.confidence.gpu }}</span>
              </div>
              <div class="mt-1 text-sm font-medium text-white">
                {{ parsedRig.matchedGpu?.name ?? parsedRig.gpuQuery ?? 'Non rilevata' }}
              </div>
            </div>

            <div class="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <div class="flex items-center justify-between text-[11px] text-slate-400">
                <span>RAM</span>
                <span class="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">{{ parsedRig.confidence.ram }}</span>
              </div>
              <div class="mt-1 text-sm font-medium text-white">
                {{ parsedRig.ramGb ? `${parsedRig.ramGb} GB` : '—' }}
              </div>
            </div>
          </div>

          <div
            v-if="parsedRig.warnings.length"
            class="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200"
          >
            {{ parsedRig.warnings.join(' · ') }}
          </div>

          <div class="grid gap-3 sm:grid-cols-5">
            <label class="text-xs text-slate-300">
              VRAM (GB)
              <input v-model.number="overrideVramGb" type="number" min="0" class="mt-1 w-full rounded border border-slate-700 bg-slate-800 px-2 py-1.5 text-sm text-white">
            </label>
            <label class="text-xs text-slate-300">
              BW VRAM (GB/s)
              <input v-model.number="overrideVramBw" type="number" min="1" class="mt-1 w-full rounded border border-slate-700 bg-slate-800 px-2 py-1.5 text-sm text-white">
            </label>
            <label class="text-xs text-slate-300">
              RAM (GB)
              <input v-model.number="overrideRamGb" :min="MIN_RAM_CAPACITY_GB" type="number" class="mt-1 w-full rounded border border-slate-700 bg-slate-800 px-2 py-1.5 text-sm text-white">
            </label>
            <label class="text-xs text-slate-300">
              BW RAM (GB/s)
              <input v-model.number="overrideRamBw" type="number" min="1" class="mt-1 w-full rounded border border-slate-700 bg-slate-800 px-2 py-1.5 text-sm text-white">
            </label>
            <label class="text-xs text-slate-300">
              Load (W)
              <input v-model.number="overrideWatts" type="number" min="1" class="mt-1 w-full rounded border border-slate-700 bg-slate-800 px-2 py-1.5 text-sm text-white">
            </label>
          </div>

          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              class="rounded-md bg-sky-500/20 px-3 py-1.5 text-xs font-semibold text-sky-300 hover:bg-sky-500/30"
              @click="saveAndSendToLane('a')"
            >
              Salva & Invia a Lane A
            </button>
            <button
              type="button"
              class="rounded-md bg-amber-500/20 px-3 py-1.5 text-xs font-semibold text-amber-300 hover:bg-amber-500/30"
              @click="saveAndSendToLane('b')"
            >
              Salva & Invia a Lane B
            </button>
          </div>
        </div>
      </section>

      <!-- Preset pronti -->
      <section class="space-y-3">
        <h2 class="text-sm font-semibold uppercase tracking-wider text-slate-400">Preset rapidi</h2>
        <div class="grid gap-3 md:grid-cols-2">
          <div
            v-for="p in presets"
            :key="p.id"
            class="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/60 p-4"
          >
            <div>
              <div class="font-medium text-white">{{ p.name }}</div>
              <div class="text-xs text-slate-400">
                {{ p.mode }} · VRAM {{ p.vramGb }}GB ({{ p.vramBandwidthGBs }} GB/s) · RAM {{ p.ramGb }}GB ({{ p.ramBandwidthGBs }} GB/s)
              </div>
            </div>
            <div class="flex gap-2">
              <button
                type="button"
                class="rounded bg-sky-500/20 px-2.5 py-1 text-xs font-medium text-sky-300 hover:bg-sky-500/30"
                @click="applyToLane('a', p.id)"
              >
                Invia a A
              </button>
              <button
                type="button"
                class="rounded bg-amber-500/20 px-2.5 py-1 text-xs font-medium text-amber-300 hover:bg-amber-500/30"
                @click="applyToLane('b', p.id)"
              >
                Invia a B
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- Component Builder -->
      <section class="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-sm font-semibold uppercase tracking-wider text-slate-400">
            Catalogo & Match di Piattaforma
          </h2>
          <span
            class="rounded-full px-2.5 py-0.5 text-xs font-medium"
            :class="compatibility.ok ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'"
          >
            {{ compatibility.ok ? 'Compatibile' : 'Check Richiesto' }}
          </span>
        </div>

        <div class="grid gap-3 md:grid-cols-4">
          <label class="space-y-1 text-xs text-slate-300">
            <span>CPU</span>
            <select v-model="selectedCpuId" class="w-full rounded-md border border-slate-700 bg-slate-800 px-2.5 py-2 text-sm text-white">
              <option v-for="c in CPU_DOCS" :key="c.id" :value="c.id">{{ c.name }}</option>
            </select>
          </label>

          <label class="space-y-1 text-xs text-slate-300">
            <span>Profilo RAM</span>
            <select v-model="selectedRamProfileId" class="w-full rounded-md border border-slate-700 bg-slate-800 px-2.5 py-2 text-sm text-white">
              <option v-for="r in compatibleRamProfiles" :key="r.id" :value="r.id">{{ r.name }}</option>
            </select>
          </label>

          <label class="space-y-1 text-xs text-slate-300">
            <span>Frequenza (MT/s) & Taglio</span>
            <div class="grid grid-cols-2 gap-1.5">
              <select v-model.number="selectedRamMtPerSec" class="rounded-md border border-slate-700 bg-slate-800 px-2 py-2 text-sm text-white">
                <option v-for="mt in compatibleRamOptions.mtPerSecOptions" :key="mt" :value="mt">{{ mt }}</option>
              </select>
              <select v-model.number="selectedRamCapacityGb" class="rounded-md border border-slate-700 bg-slate-800 px-2 py-2 text-sm text-white">
                <option v-for="cap in compatibleRamOptions.capacitiesGb" :key="cap" :value="cap">{{ cap }} GB</option>
              </select>
            </div>
          </label>

          <label class="space-y-1 text-xs text-slate-300">
            <span>Banchi (stick)</span>
            <select v-model.number="selectedRamSticks" class="w-full rounded-md border border-slate-700 bg-slate-800 px-2.5 py-2 text-sm text-white">
              <option :value="1">1 stick</option>
              <option :value="2">2 stick</option>
              <option :value="4">4 stick</option>
              <option :value="8">8 stick</option>
            </select>
          </label>
        </div>

        <div v-if="compatibility.issues.length" class="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
          {{ compatibility.issues.join(' · ') }}
        </div>

        <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div class="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
            <div class="text-[11px] text-slate-400">Canali attivi</div>
            <div class="text-base font-semibold text-white">{{ compatibility.activeChannels }} ch</div>
          </div>
          <div class="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
            <div class="text-[11px] text-slate-400">MT/s stimati</div>
            <div class="text-base font-semibold text-white">{{ compatibility.effectiveMt }}</div>
          </div>
          <div class="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
            <div class="text-[11px] text-slate-400">BW teorica RAM</div>
            <div class="text-base font-semibold text-white">{{ compatibility.theoreticalBwGBs }} GB/s</div>
          </div>
          <div class="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
            <div class="text-[11px] text-slate-400">Match multiplier</div>
            <div class="text-base font-semibold text-white">x{{ compatibility.matchMultiplier }}</div>
          </div>
        </div>

        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            class="rounded-md bg-sky-500/20 px-3 py-1.5 text-xs font-semibold text-sky-300 hover:bg-sky-500/30"
            @click="saveBuilderAndSendToLane('a')"
          >
            Salva & Invia a Lane A
          </button>
          <button
            type="button"
            class="rounded-md bg-amber-500/20 px-3 py-1.5 text-xs font-semibold text-amber-300 hover:bg-amber-500/30"
            @click="saveBuilderAndSendToLane('b')"
          >
            Salva & Invia a Lane B
          </button>
        </div>
      </section>
    </main>
  </div>
</template>