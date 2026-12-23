export type MemoryMode = 'dedicated' | 'hybrid-offload' | 'unified' | 'cpu-only'

export interface HardwareProfile {
  id: string
  name: string
  mode: MemoryMode
  vramGb: number
  vramBandwidthGBs: number
  ramGb: number
  ramBandwidthGBs: number
  estimatedWatts: number
}

export interface ModelSpec {
  id: string
  name: string
  paramsB: number
  weightGb: number
  bandwidthEfficiency: number
}