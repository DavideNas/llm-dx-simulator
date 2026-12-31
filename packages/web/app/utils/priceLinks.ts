import type { HardwareProfile } from '~/types/simulator'

export type PriceAggregator = 'idealo' | 'geizhals' | 'trovaprezzi'

export interface ComponentPriceLink {
  role: 'SBC' | 'System' | 'GPU' | 'CPU' | 'RAM'
  label: string
  query: string
  url: string
  sourceLabel?: string
  isOverride?: boolean
  note?: string
}

export interface HardwareLinkOverride {
  url: string
  sourceLabel: string
  preferredAggregator?: PriceAggregator
  note?: string
}

const HARDWARE_LINK_OVERRIDES: Record<string, HardwareLinkOverride> = {
  'olares-one-rtx5090m': {
    url: 'https://www.olares.com/one',
    sourceLabel: 'Sito ufficiale',
    note: 'Aggregatori non affidabili per questo SKU e campagna Kickstarter non aggiornata'
  }
}

export function getHardwareLinkOverride(
  hw: Pick<HardwareProfile, 'id' | 'name'> | string | undefined
): HardwareLinkOverride | null {
  if (!hw) return null

  if (typeof hw === 'string') {
    if (HARDWARE_LINK_OVERRIDES[hw]) return HARDWARE_LINK_OVERRIDES[hw]
    if (/\bolares\s+one\b/i.test(hw)) {
      return HARDWARE_LINK_OVERRIDES['olares-one-rtx5090m'] ?? null
    }
    return null
  }

  if (hw.id && HARDWARE_LINK_OVERRIDES[hw.id]) {
    return HARDWARE_LINK_OVERRIDES[hw.id]
  }
  if (hw.name && /\bolares\s+one\b/i.test(hw.name)) {
    return HARDWARE_LINK_OVERRIDES['olares-one-rtx5090m'] ?? null
  }
  return null
}

function normalizeQuery(raw: string): string {
  return raw
    .replace(/★/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function buildAggregatorUrl(query: string, aggregator: PriceAggregator): string {
  const cleaned = normalizeQuery(query)
  if (!cleaned) {
    if (aggregator === 'geizhals') return 'https://geizhals.de/'
    if (aggregator === 'trovaprezzi') return 'https://www.trovaprezzi.it/'
    return 'https://www.idealo.it/'
  }

  const q = encodeURIComponent(cleaned)
  if (aggregator === 'geizhals') {
    return `https://geizhals.de/?fs=${q}&view=list`
  }
  if (aggregator === 'trovaprezzi') {
    return `https://www.trovaprezzi.it/categoria.aspx?id=-1&libera=${q}`
  }
  return `https://www.idealo.it/risultati.html?q=${q}`
}

function cleanGpuLabel(raw: string): string {
  return raw.replace(/\(.*?\)/g, '').replace(/\s{2,}/g, ' ').trim()
}

function splitCustomRigName(name: string): { gpu?: string; cpu?: string } {
  const parts = normalizeQuery(name)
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

function buildSingleSystemQuery(hw: HardwareProfile): string {
  const cleanName = normalizeQuery(hw.name)
  const looksLikeDesktopRig =
    /\b(9950x|9800x3d|14900k|285k|5090|4090)\b/i.test(cleanName) &&
    cleanName.includes('+')

  if (hw.category === 'laptop' && looksLikeDesktopRig) {
    return (
      [hw.components?.cpu, hw.components?.gpu, 'laptop']
        .filter(Boolean)
        .join(' ')
        .trim() || cleanName
    )
  }

  return cleanName
}

export function getHardwareComponentLinks(
  hw: HardwareProfile | undefined,
  aggregator: PriceAggregator = 'idealo'
): ComponentPriceLink[] {
  if (!hw) return []

  const override = getHardwareLinkOverride(hw)
  const effectiveAggregator = override?.preferredAggregator ?? aggregator

  const isEdgeSbc =
    hw.mode === 'cpu-only' || /raspberry\s*pi/i.test(hw.name)

  if (isEdgeSbc) {
    const query = normalizeQuery(hw.name)
    return [
      {
        role: 'SBC',
        label: hw.name,
        query,
        url: override?.url ?? buildAggregatorUrl(query, effectiveAggregator),
        sourceLabel: override?.sourceLabel,
        isOverride: Boolean(override),
        note: override?.note
      }
    ]
  }

  const isSingleSystem =
    hw.mode === 'unified' ||
    hw.category === 'laptop' ||
    hw.category === 'mac' ||
    hw.category === 'macbook' ||
    hw.category === 'mini'

  if (isSingleSystem) {
    const query = buildSingleSystemQuery(hw)
    return [
      {
        role: 'System',
        label: hw.name,
        query,
        url: override?.url ?? buildAggregatorUrl(query, effectiveAggregator),
        sourceLabel: override?.sourceLabel,
        isOverride: Boolean(override),
        note: override?.note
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
      url: buildAggregatorUrl(gpuQuery, effectiveAggregator)
    },
    {
      role: 'CPU',
      label: cpuQuery,
      query: cpuQuery,
      url: buildAggregatorUrl(cpuQuery, effectiveAggregator)
    },
    {
      role: 'RAM',
      label: ramQuery,
      query: ramQuery,
      url: buildAggregatorUrl(ramQuery, effectiveAggregator)
    }
  ]
}