import type { HardwareProfile } from '~/types/simulator'

export type PriceAggregator = 'idealo' | 'geizhals' | 'trovaprezzi'

export type LinkAuditStatus = 'ok' | 'unverified' | 'false-positive' | 'missing'

export interface StoreLinkAuditEntry {
  status: LinkAuditStatus
  lastChecked?: string
  note?: string
}

export interface StoreLinkItem {
  aggregator: PriceAggregator
  label: string
  url: string
  isOverride?: boolean
  sourceLabel?: string
  note?: string
  auditStatus?: LinkAuditStatus
}

export interface ComponentPriceLink {
  role: 'SBC' | 'System' | 'GPU' | 'CPU' | 'RAM'
  label: string
  query: string
  url: string
  sourceLabel?: string
  isOverride?: boolean
  note?: string
  storeLinks: StoreLinkItem[]
}

export interface HardwareLinkOverride {
  url: string
  sourceLabel: string
  preferredAggregator?: PriceAggregator
  note?: string
}

export const ALLOWED_PRICE_HOSTS = new Set([
  'www.idealo.it',
  'idealo.it',
  'geizhals.de',
  'www.geizhals.de',
  'www.trovaprezzi.it',
  'trovaprezzi.it',
  'www.olares.com',
  'olares.com',
  'www.amd.com',
  'amd.com'
])

export function isAllowedPriceUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:') return false
    return ALLOWED_PRICE_HOSTS.has(parsed.hostname.toLowerCase())
  } catch {
    return false
  }
}

const AGGREGATOR_LABELS: Record<PriceAggregator, string> = {
  idealo: 'Idealo',
  trovaprezzi: 'Trovaprezzi',
  geizhals: 'Geizhals'
}

const DEFAULT_STORE_ORDER: readonly PriceAggregator[] = [
  'idealo',
  'trovaprezzi',
  'geizhals'
]

const HARDWARE_LINK_OVERRIDES: Record<string, HardwareLinkOverride> = {
  'olares-one-rtx5090m': {
    url: 'https://www.olares.com/one',
    sourceLabel: 'Sito ufficiale',
    note: 'Aggregatori non affidabili per questo SKU e campagna Kickstarter non aggiornata'
  },
  'amd-instinct-mi300x-192gb': {
    url: 'https://www.amd.com/en/products/accelerators/instinct/mi300/mi300x.html',
    sourceLabel: 'Sito ufficiale',
    note: 'Scheda ufficiale AMD (i comparatori consumer tendono a ripiegare su MI210 64GB)'
  }
}

const GPU_COMPONENT_OVERRIDES: Array<{ pattern: RegExp; override: HardwareLinkOverride }> = [
  {
    pattern: /\b(mi300x|instinct\s*mi300x)\b/i,
    override: HARDWARE_LINK_OVERRIDES['amd-instinct-mi300x-192gb']
  }
]

/**
 * Mappa di audit separata dai link attivi: permette di tracciare buchi di catalogo
 * o falsi positivi senza mostrare pill fuorvianti in UI.
 */
export const COMPONENT_LINK_AUDIT: Record<
  string,
  Partial<Record<PriceAggregator, StoreLinkAuditEntry>>
> = {
  'gpu:mi300x': {
    idealo: { status: 'false-positive', note: 'Ripiega su AMD Radeon Instinct MI210 64GB' },
    geizhals: { status: 'false-positive', note: 'Ripiega su AMD Radeon Instinct MI210 64GB' },
    trovaprezzi: { status: 'missing', note: 'SKU datacenter assente' }
  },
  'ram:ddr5-6400 128gb': {
    trovaprezzi: { status: 'unverified', note: 'Nessun match stabile per il taglio/kit' }
  }
}

function getGpuOverride(query: string): HardwareLinkOverride | null {
  const cleaned = normalizeQuery(query)
  if (!cleaned) return null
  const match = GPU_COMPONENT_OVERRIDES.find(entry => entry.pattern.test(cleaned))
  return match?.override ?? null
}

function getAuditEntry(
  role: ComponentPriceLink['role'],
  query: string,
  aggregator: PriceAggregator
): StoreLinkAuditEntry | undefined {
  const normalized = normalizeQuery(query).toLowerCase()
  const key = `${role.toLowerCase()}:${normalized}`
  if (COMPONENT_LINK_AUDIT[key]?.[aggregator]) {
    return COMPONENT_LINK_AUDIT[key][aggregator]
  }
  if (role === 'GPU' && /\bmi300x\b/i.test(normalized)) {
    return COMPONENT_LINK_AUDIT['gpu:mi300x']?.[aggregator]
  }
  return undefined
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
    if (/\bmi300x\b/i.test(hw)) {
      return HARDWARE_LINK_OVERRIDES['amd-instinct-mi300x-192gb'] ?? null
    }
    return null
  }

  if (hw.id && HARDWARE_LINK_OVERRIDES[hw.id]) {
    return HARDWARE_LINK_OVERRIDES[hw.id]
  }
  if (hw.name && /\bolares\s+one\b/i.test(hw.name)) {
    return HARDWARE_LINK_OVERRIDES['olares-one-rtx5090m'] ?? null
  }
  if (hw.name && /\bmi300x\b/i.test(hw.name)) {
    return HARDWARE_LINK_OVERRIDES['amd-instinct-mi300x-192gb'] ?? null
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

function buildStoreLinks(
  role: ComponentPriceLink['role'],
  query: string,
  preferredAggregator: PriceAggregator,
  override?: HardwareLinkOverride | null
): StoreLinkItem[] {
  if (override) {
    const safeUrl = isAllowedPriceUrl(override.url) ? override.url : '#top'
    return [
      {
        aggregator: override.preferredAggregator ?? preferredAggregator,
        label: override.sourceLabel || 'Sito ufficiale',
        url: safeUrl,
        isOverride: true,
        sourceLabel: override.sourceLabel,
        note: override.note,
        auditStatus: 'ok'
      }
    ]
  }

  const ordered = [
    preferredAggregator,
    ...DEFAULT_STORE_ORDER.filter(a => a !== preferredAggregator)
  ]

  return ordered
    .filter(aggregator => {
      const audit = getAuditEntry(role, query, aggregator)
      return audit?.status !== 'false-positive' && audit?.status !== 'missing'
    })
    .map(aggregator => {
      const audit = getAuditEntry(role, query, aggregator)
      return {
        aggregator,
        label: AGGREGATOR_LABELS[aggregator],
        url: buildAggregatorUrl(query, aggregator),
        note: audit?.note,
        auditStatus: audit?.status ?? 'ok'
      }
    })
}

function cleanGpuLabel(raw: string): string {
  return raw.replace(/\(.*?\)/g, '').replace(/\s{2,}/g, ' ').trim()
}

function splitCustomRigName(name: string): { gpu?: string; cpu?: string } {
  const parts = normalizeQuery(name)
    .split('+')
    .map(p => p.trim())
    .filter(Boolean)

  const gpu = parts.find(p => /rtx|gtx|rx|arc|quadro|gpu|mi300/i.test(p))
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
    const storeLinks = buildStoreLinks('SBC', query, effectiveAggregator, override)
    return [
      {
        role: 'SBC',
        label: hw.name,
        query,
        url: storeLinks[0]?.url ?? '#top',
        sourceLabel: override?.sourceLabel,
        isOverride: Boolean(override),
        note: override?.note,
        storeLinks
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
    const storeLinks = buildStoreLinks('System', query, effectiveAggregator, override)
    return [
      {
        role: 'System',
        label: hw.name,
        query,
        url: storeLinks[0]?.url ?? '#top',
        sourceLabel: override?.sourceLabel,
        isOverride: Boolean(override),
        note: override?.note,
        storeLinks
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

  const gpuOverride = override ?? getGpuOverride(gpuQuery)
  const gpuLinks = buildStoreLinks('GPU', gpuQuery, effectiveAggregator, gpuOverride)
  const cpuLinks = buildStoreLinks('CPU', cpuQuery, effectiveAggregator)
  const ramLinks = buildStoreLinks('RAM', ramQuery, effectiveAggregator)

  return [
    {
      role: 'GPU',
      label: gpuQuery,
      query: gpuQuery,
      url: gpuLinks[0]?.url ?? '#top',
      sourceLabel: gpuOverride?.sourceLabel,
      isOverride: Boolean(gpuOverride),
      note: gpuOverride?.note,
      storeLinks: gpuLinks
    },
    {
      role: 'CPU',
      label: cpuQuery,
      query: cpuQuery,
      url: cpuLinks[0]?.url ?? '#top',
      storeLinks: cpuLinks
    },
    {
      role: 'RAM',
      label: ramQuery,
      query: ramQuery,
      url: ramLinks[0]?.url ?? '#top',
      storeLinks: ramLinks
    }
  ]
}