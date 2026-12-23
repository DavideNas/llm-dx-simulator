<script setup lang="ts">
import hardwarePresetsJson from '~/data/hardwarePresets.json'
import type { HardwareProfile } from '~/types/simulator'
import {
  buildHardwareProfileFromRig,
  parseAndResolveRig,
  type ParsedRigResult
} from '~/utils/rigResolver'

interface CpuItem {
  id: string
  name: string
  channelsMax: number
  tflopsFp16Proxy: number
  tdpWatts: number
}

interface MotherboardItem {
  id: string
  name: string
  memoryType: 'DDR5' | 'UNIFIED'
  channels: number
  pcieGen: 4 | 5
}

interface RamKitItem {
  id: string
  name: string
  memoryType: 'DDR5' | 'UNIFIED'
  mtPerSec: number
  sticks: number
  capacityGb: number
}

const CUSTOM_PRESETS_KEY = 'llm-dx-custom-presets-v1'
const presets = hardwarePresetsJson as HardwareProfile[]

const cpus: CpuItem[] = [
  { id: '9800x3d', name: 'Ryzen 7 9800X3D', channelsMax: 2, tflopsFp16Proxy: 4.5, tdpWatts: 120 },
  { id: '9700x', name: 'Ryzen 7 9700X', channelsMax: 2, tflopsFp16Proxy: 4.2, tdpWatts: 65 },
  { id: 'epyc-9004-6ch', name: 'EPYC Server (6-ch profile)', channelsMax: 6, tflopsFp16Proxy: 12.0, tdpWatts: 240 }
]

const motherboards: MotherboardItem[] = [
  { id: 'x870-atx', name: 'X870 Dual-Channel ATX', memoryType: 'DDR5', channels: 2, pcieGen: 5 },
  { id: 'sp5-6ch', name: 'SP5 6-Channel Board', memoryType: 'DDR5', channels: 6, pcieGen: 5 },
  { id: 'soc-unified', name: 'SoC Unified Board', memoryType: 'UNIFIED', channels: 8, pcieGen: 5 }
]

const ramKits: RamKitItem[] = [
  { id: 'ddr5-6000-64', name: '64GB DDR5-6000 (2x32)', memoryType: 'DDR5', mtPerSec: 6000, sticks: 2, capacityGb: 64 },
  { id: 'ddr5-5600-128', name: '128GB DDR5-5600 (4x32)', memoryType: 'DDR5', mtPerSec: 5600, sticks: 4, capacityGb: 128 },
  { id: 'unified-128', name: '128GB Unified LPDDR5X', memoryType: 'UNIFIED', mtPerSec: 8533, sticks: 8, capacityGb: 128 }
]

const selectedCpuId = ref(cpus[0].id)
const selectedMoboId = ref(motherboards[0].id)
const selectedRamId = ref(ramKits[0].id)

const cpu = computed(() => cpus.find(c => c.id === selectedCpuId.value) ?? cpus[0])
const mobo = computed(() => motherboards.find(m => m.id === selectedMoboId.value) ?? motherboards[0])
const ram = computed(() => ramKits.find(r => r.id === selectedRamId.value) ?? ramKits[0])

const compatibility = computed(() => {
  const issues: string[] = []
  if (mobo.value.memoryType !== ram.value.memoryType) {
    issues.push(`Incompatibilità memoria: ${mobo.value.memoryType} vs ${ram.value.memoryType}`)
  }

  const activeChannels = Math.min(cpu.value.channelsMax, mobo.value.channels)
  const stickPenalty = ram.value.memoryType === 'DDR5' && ram.value.sticks > activeChannels ? 0.78 : 1.0
  const effectiveMt = ram.value.memoryType === 'DDR5' && ram.value.sticks >= 4
    ? Math.min(ram.value.mtPerSec, 5200)
    : ram.value.mtPerSec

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

// --- Paste Your Rig ---
const rigInput = ref(
  'ASUS ProArt P16 OLED AMD Ryzen™ AI 9 HX 370 32GB GeForce RTX 5070 Ti 1TB 16" 4K Touch Windows 11 Pro'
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

  if (res.matchedGpu) {
    overrideVramGb.value = res.matchedGpu.vramGb
    overrideVramBw.value = res.matchedGpu.bandwidthGBs
  }
  if (res.ramGb) {
    overrideRamGb.value = res.ramGb
  }
  const cpuWatts = res.matchedCpu?.tdpWatts ?? 65
  const gpuWatts = res.matchedGpu?.tdpWatts ?? 115
  overrideWatts.value = cpuWatts + gpuWatts
}

async function saveAndSendToLane(lane: 'a' | 'b') {
  if (!parsedRig.value) analyzeRig()

  const profile = buildHardwareProfileFromRig(parsedRig.value!, {
    vramGb: overrideVramGb.value,
    vramBandwidthGBs: overrideVramBw.value,
    ramGb: overrideRamGb.value,
    ramBandwidthGBs: overrideRamBw.value,
    tdpWatts: overrideWatts.value
  })

  if (import.meta.client) {
    const existing: HardwareProfile[] = JSON.parse(localStorage.getItem(CUSTOM_PRESETS_KEY) || '[]')
    existing.unshift(profile)
    localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(existing.slice(0, 20)))
  }

  await navigateTo({
    path: '/',
    query: { [lane]: profile.id }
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
          <p class="text-xs text-slate-400">Configurazioni pronte, auto-parse da testo e composizione componenti</p>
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
                <span>RAM / Storage</span>
                <span class="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">{{ parsedRig.confidence.ram }}</span>
              </div>
              <div class="mt-1 text-sm font-medium text-white">
                {{ parsedRig.ramGb ? `${parsedRig.ramGb} GB` : '—' }}
                <span v-if="parsedRig.storageGb" class="text-xs text-slate-400">· {{ parsedRig.storageGb }} GB SSD</span>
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
              <input v-model.number="overrideRamGb" type="number" min="1" class="mt-1 w-full rounded border border-slate-700 bg-slate-800 px-2 py-1.5 text-sm text-white">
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
            Catalogo & Match di Piattaforma (bozza)
          </h2>
          <span
            class="rounded-full px-2.5 py-0.5 text-xs font-medium"
            :class="compatibility.ok ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'"
          >
            {{ compatibility.ok ? 'Compatibile' : 'Check Richiesto' }}
          </span>
        </div>

        <div class="grid gap-3 md:grid-cols-3">
          <label class="space-y-1 text-xs text-slate-300">
            <span>CPU</span>
            <select v-model="selectedCpuId" class="w-full rounded-md border border-slate-700 bg-slate-800 px-2.5 py-2 text-sm text-white">
              <option v-for="c in cpus" :key="c.id" :value="c.id">{{ c.name }}</option>
            </select>
          </label>

          <label class="space-y-1 text-xs text-slate-300">
            <span>Motherboard</span>
            <select v-model="selectedMoboId" class="w-full rounded-md border border-slate-700 bg-slate-800 px-2.5 py-2 text-sm text-white">
              <option v-for="m in motherboards" :key="m.id" :value="m.id">{{ m.name }}</option>
            </select>
          </label>

          <label class="space-y-1 text-xs text-slate-300">
            <span>Kit Memoria</span>
            <select v-model="selectedRamId" class="w-full rounded-md border border-slate-700 bg-slate-800 px-2.5 py-2 text-sm text-white">
              <option v-for="r in ramKits" :key="r.id" :value="r.id">{{ r.name }}</option>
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
      </section>
    </main>
  </div>
</template>