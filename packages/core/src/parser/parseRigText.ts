import type { RigCategory } from '~/utils/hardwareDb'
import { parseAndResolveRig } from '~/utils/rigResolver'

export interface ParsedRigResult {
  raw: string
  category?: RigCategory
  brand?: string
  modelHint?: string
  cpuQuery?: string
  gpuQuery?: string
  ramGb?: number
  storageGb?: number
  isLaptop: boolean
  matchedIds: {
    cpuId?: string
    gpuId?: string
    secondaryGpuId?: string
  }
  warnings: string[]
}

/**
 * @deprecated Usa `parseAndResolveRig` da `~/utils/rigResolver`.
 * Mantenuto solo per retrocompatibilità con eventuali call-site legacy.
 */
export function parseRigText(input: string): ParsedRigResult {
  const resolved = parseAndResolveRig(input)

  const brandMatch = resolved.raw.match(
    /\b(ASUS|Apple|Lenovo|MSI|Dell|HP|Acer|Framework|Minisforum|Beelink|NVIDIA)\b/i
  )

  return {
    raw: resolved.raw,
    category: resolved.category,
    brand: brandMatch?.[1],
    modelHint: resolved.isLaptop ? 'laptop' : resolved.category,
    cpuQuery: resolved.cpuQuery,
    gpuQuery: resolved.gpuQuery,
    ramGb: resolved.ramGb,
    storageGb: resolved.storageGb,
    isLaptop: resolved.isLaptop,
    matchedIds: {
      cpuId: resolved.matchedCpu?.id,
      gpuId: resolved.matchedGpu?.id,
      secondaryGpuId: resolved.matchedSecondaryGpu?.id
    },
    warnings: resolved.warnings
  }
}