export type MemoryMode = 'dedicated' | 'hybrid-offload' | 'unified' | 'cpu-only'

export type HardwareCategory = 'pc' | 'mac' | 'macbook' | 'laptop' | 'mini'

export interface DualGpuConfig {
  enabled: boolean
  secondaryGpuId?: string
  secondaryGpuName?: string
  secondaryVramGb?: number
  secondaryBandwidthGBs?: number
  secondaryTdpWatts?: number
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
}

export interface ModelSpec {
  id: string
  name: string
  paramsB: number
  weightGb: number
  bandwidthEfficiency: number
}