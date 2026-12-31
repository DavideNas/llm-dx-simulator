import type { HardwareProfile } from '~/types/simulator'

export type PsuTier = 'bronze' | 'silver' | 'gold' | 'platinum' | 'titanium'
export type PowerDeliveryKind = 'atx-psu' | 'integrated-dc'

export interface PsuTierMeta {
  label: string
  efficiency: number
  color: string
}

export interface WallPowerEstimate {
  tier: PsuTier
  deliveryKind: PowerDeliveryKind
  usesAtxPsu: boolean
  label: string
  efficiency: number
  loadWatts: number
  wallWatts: number
  kw: number
  kwhPerHour: number
}

export interface HardwarePowerContext {
  category?: HardwareProfile['category'] | string
  mode?: HardwareProfile['mode'] | string
  isCustom?: boolean
  dualGpuEnabled?: boolean
}

export const PSU_TIERS: Record<PsuTier, PsuTierMeta> = {
  bronze: { label: '80+ Bronze', efficiency: 0.85, color: '#cd7f32' },
  silver: { label: '80+ Silver', efficiency: 0.88, color: '#c0c0c0' },
  gold: { label: '80+ Gold', efficiency: 0.90, color: '#eab308' },
  platinum: { label: '80+ Platinum', efficiency: 0.92, color: '#e2e8f0' },
  titanium: { label: '80+ Titanium', efficiency: 0.94, color: '#94a3b8' }
}

export const PSU_TIER_ORDER: PsuTier[] = [
  'bronze',
  'silver',
  'gold',
  'platinum',
  'titanium'
]

const INTEGRATED_DC_EFFICIENCY = 0.90

export function normalizePsuTier(tier: unknown, fallback: PsuTier = 'gold'): PsuTier {
  if (typeof tier === 'string' && tier in PSU_TIERS) {
    return tier as PsuTier
  }
  return fallback
}

export function usesAtxPsu(context?: HardwarePowerContext): boolean {
  if (!context) return true

  const mode = context.mode
  if (mode === 'unified' || mode === 'cpu-only') {
    return false
  }

  const category = context.category
  if (
    category === 'mac' ||
    category === 'macbook' ||
    category === 'mini' ||
    category === 'laptop'
  ) {
    return false
  }

  if (category === 'pc' || category === 'workstation' || context.dualGpuEnabled) {
    return true
  }

  return true
}

export function calcWallPower(
  loadWatts: number,
  tier: PsuTier = 'gold',
  context?: HardwarePowerContext
): WallPowerEstimate {
  const safeTier = normalizePsuTier(tier)
  const atxPsu = usesAtxPsu(context)
  const meta = PSU_TIERS[safeTier]

  const efficiency = atxPsu ? meta.efficiency : INTEGRATED_DC_EFFICIENCY
  const label = atxPsu ? meta.label : 'PSU integrato / DC'
  const deliveryKind: PowerDeliveryKind = atxPsu ? 'atx-psu' : 'integrated-dc'

  const safeLoadWatts =
    typeof loadWatts === 'number' && Number.isFinite(loadWatts)
      ? Math.max(0, Math.round(loadWatts))
      : 0

  const wallWatts =
    safeLoadWatts > 0 ? Math.round(safeLoadWatts / efficiency) : 0
  const kw = Number((wallWatts / 1000).toFixed(3))

  return {
    tier: safeTier,
    deliveryKind,
    usesAtxPsu: atxPsu,
    label,
    efficiency,
    loadWatts: safeLoadWatts,
    wallWatts,
    kw,
    kwhPerHour: kw
  }
}

export function estimateEnergyCostEur(
  kwhPerHour: number,
  pricePerKwhEur = 0.25,
  hours = 1
): number {
  const safeKwh = Number.isFinite(kwhPerHour) ? Math.max(0, kwhPerHour) : 0
  const safePrice = Number.isFinite(pricePerKwhEur) ? Math.max(0, pricePerKwhEur) : 0
  const safeHours = Number.isFinite(hours) ? Math.max(0, hours) : 0
  return Number((safeKwh * safePrice * safeHours).toFixed(2))
}