import type { HardwareProfile } from '~/types/simulator'

export type PriceAggregator = 'idealo' | 'geizhals' | 'trovaprezzi'

export interface ComponentPriceLink {
  role: 'SBC' | 'System' | 'GPU' | 'CPU' | 'RAM'
  label: string
  query: string
  url: string
}

export function buildAggregatorUrl(query: string, aggregator: PriceAggregator): string {
  const q = encodeURIComponent(query.trim())
  if (aggregator === 'geizhals') {
    return `https://geizhals.de/?fs=${q}&view=list`
  }
  if (aggregator === 'trovaprezzi') {
    return `https://www.trovaprezzi.it/ricerca?q=${q}`
  }
  return `https://www.idealo.it/risultati.html?q=${q}`
}

function cleanGpuLabel(raw: string): string {
  return raw.replace(/\(.*?\)/g, '').replace(/\s{2,}/g, ' ').trim()
}

function splitCustomRigName(name: string): { gpu?: string; cpu?: string } {
  const parts = name
    .replace(/^★\s*/, '')
    .split('+')
    .map(p => p.trim())
    .filter(Boolean)

  const gpu = parts.find(p => /rtx|gtx|rx|arc|quadro|gpu/i.test(p))
  const cpu = parts.find(p => /ryzen|core\s*i|ultra|xeon|epyc|threadripper/i.test(p))

  return {
    gpu: gpu ?? (parts.length > 1 ? parts[0] : undefined),
    cpu: cpu ?? (parts.length > 1 ? parts[1] : undefined)
  }
}

function inferRamType(hw: HardwareProfile): string {
  if (hw.components?.ramType) {
    return hw.components.ramType.replace(/\s*MT\/s$/i, '').trim()
  }
  if (hw.ramBandwidthGBs >= 60) return 'DDR5'
  return 'DDR4'
}

export function getHardwareComponentLinks(
  hw: HardwareProfile | undefined,
  aggregator: PriceAggregator = 'idealo'
): ComponentPriceLink[] {
  if (!hw) return []

  const isEdgeSbc =
    hw.mode === 'cpu-only' || /raspberry\s*pi/i.test(hw.name)

  if (isEdgeSbc) {
    return [
      {
        role: 'SBC',
        label: hw.name,
        query: hw.name,
        url: buildAggregatorUrl(hw.name, aggregator)
      }
    ]
  }

  if (hw.mode === 'unified') {
    return [
      {
        role: 'System',
        label: hw.name,
        query: hw.name,
        url: buildAggregatorUrl(hw.name, aggregator)
      }
    ]
  }

  const parsed = splitCustomRigName(hw.name)
  const gpuQuery = cleanGpuLabel(
    hw.components?.gpu ||
      parsed.gpu ||
      (hw.vramGb > 0 ? `GPU ${hw.vramGb}GB VRAM` : hw.name)
  )
  const cpuQuery =
    hw.components?.cpu ||
    parsed.cpu ||
    'CPU desktop'
  const ramGb = hw.components?.ramGb ?? hw.ramGb
  const ramType = inferRamType(hw)
  const ramQuery = `${ramType} ${ramGb}GB`.trim()

  return [
    {
      role: 'GPU',
      label: gpuQuery,
      query: gpuQuery,
      url: buildAggregatorUrl(gpuQuery, aggregator)
    },
    {
      role: 'CPU',
      label: cpuQuery,
      query: cpuQuery,
      url: buildAggregatorUrl(cpuQuery, aggregator)
    },
    {
      role: 'RAM',
      label: ramQuery,
      query: ramQuery,
      url: buildAggregatorUrl(ramQuery, aggregator)
    }
  ]
}