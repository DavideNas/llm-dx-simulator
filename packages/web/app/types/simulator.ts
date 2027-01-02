export type MemoryMode = 'dedicated' | 'hybrid-offload' | 'unified' | 'cpu-only'

export type HardwareCategory = 'pc' | 'mac' | 'macbook' | 'laptop' | 'mini'

export type HardwareFormFactor = 'desktop' | 'laptop' | 'mini' | 'appliance' | string

export type HardwareEditableField = 'variantId' | 'estimatedWatts' | 'ramGb' | 'vramGb' | string

export type ModelArchitecture = 'dense' | 'moe'

export type ModelPrecisionBucket = 4 | 8 | 16

export type ModelVendor =
  | 'Qwen'
  | 'Google'
  | 'Mistral'
  | 'IBM'
  | 'NVIDIA'
  | 'Microsoft'
  | 'Z.ai'
  | 'OpenAI'
  | 'Meta'
  | 'Altro'

export type ModelGroup =
  | 'Preset storici'
  | 'Compatti (≤ 12B)'
  | 'Media taglia (20B–32B)'
  | 'Grandi / Offload (70B+)'
  | 'MoE / Agentic'
  | 'Open Weights'
  | 'Compact / Edge'

export interface DualGpuConfig {
  enabled: boolean
  secondaryGpuId?: string
  secondaryGpuName?: string
  secondaryVramGb?: number
  secondaryBandwidthGBs?: number
  secondaryTdpWatts?: number
}

export interface HardwareComponentsMeta {
  cpu?: string
  gpu?: string
  ramType?: string
  ramGb?: number
}

export interface HardwareVariantSpec {
  id: string
  label: string
  cpuId?: string | null
  gpuId?: string | null
  ramGb: number
  vramGb: number
  mtPerSec?: number
  bandwidthGBs: number
  estimatedWatts: number
  hint?: string
}

export interface HardwareProfile {
  id: string
  name: string
  category?: HardwareCategory
  formFactor?: HardwareFormFactor
  mode: MemoryMode
  lockTopology?: boolean
  lockParts?: boolean
  editableFields?: HardwareEditableField[]
  cpuId?: string | null
  gpuId?: string | null
  ramId?: string | null
  mtPerSec?: number
  vramGb: number
  vramBandwidthGBs: number
  ramGb: number
  ramBandwidthGBs: number
  estimatedWatts: number
  variants?: HardwareVariantSpec[]
  activeVariantId?: string
  hint?: string
  note?: string
  isCustom?: boolean
  dualGpu?: DualGpuConfig
  components?: HardwareComponentsMeta
}

export interface ModelSpec {
  id: string
  name: string
  vendor?: ModelVendor | string
  architecture?: ModelArchitecture
  paramsB: number
  paramsActiveB?: number
  quantization?: string
  bits?: ModelPrecisionBucket | number
  weightGb: number
  overheadFactor?: number
  maxContextTokens?: number
  bandwidthEfficiency: number
  group?: ModelGroup | string
  hint?: string
}