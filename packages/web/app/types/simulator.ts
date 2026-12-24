export type MemoryMode = 'dedicated' | 'hybrid-offload' | 'unified' | 'cpu-only'

export type HardwareCategory = 'pc' | 'mac' | 'macbook' | 'laptop' | 'mini'

export type ModelGroup = 'Preset storici' | 'Compatti (≤ 12B)' | 'Media taglia (20B–32B)' | 'Grandi / Offload (70B+)'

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

export interface HardwareProfile {
  id: string
  name: string
  category?: HardwareCategory
  mode: MemoryMode
  vramGb: number
  vramBandwidthGBs: number
  ramGb: number
  ramBandwidthGBs: number
  estimatedWatts: number
  dualGpu?: DualGpuConfig
  components?: HardwareComponentsMeta
}

export interface ModelSpec {
  id: string
  name: string
  paramsB: number
  weightGb: number
  bandwidthEfficiency: number
  group?: ModelGroup
  hint?: string
}