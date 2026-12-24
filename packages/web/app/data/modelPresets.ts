import type { ModelGroup, ModelSpec } from '~/types/simulator'

export const modelGroups: ModelGroup[] = [
  'Preset storici',
  'Compatti (≤ 12B)',
  'Media taglia (20B–32B)',
  'Grandi / Offload (70B+)'
]

export const modelPresets: ModelSpec[] = [
  {
    id: 'qwen-coder-32b-q4',
    name: 'Qwen2.5-Coder 32B (Q4_K_M)',
    paramsB: 32,
    weightGb: 19.5,
    bandwidthEfficiency: 0.75,
    group: 'Preset storici',
    hint: 'Codice · ~20 GB'
  },
  {
    id: 'llama-70b-q4',
    name: 'Llama 3.3 70B (Q4_K_M)',
    paramsB: 70,
    weightGb: 40.5,
    bandwidthEfficiency: 0.72,
    group: 'Preset storici',
    hint: 'Molto pesante · ~41 GB'
  },
  {
    id: 'deepseek-r1-32b-q4',
    name: 'DeepSeek-R1 Distill 32B (Q4)',
    paramsB: 32,
    weightGb: 19.8,
    bandwidthEfficiency: 0.74,
    group: 'Preset storici',
    hint: 'Ragionamento · ~20 GB'
  },
  {
    id: 'gemma-27b-q4',
    name: 'Gemma 3 27B (Q4_K_M)',
    paramsB: 27,
    weightGb: 16.5,
    bandwidthEfficiency: 0.78,
    group: 'Preset storici',
    hint: 'Bilanciato · ~17 GB'
  },
  {
    id: 'phi-4-mini-q4',
    name: 'Phi-4-mini (Q4_K_M)',
    paramsB: 3.8,
    weightGb: 2.6,
    bandwidthEfficiency: 0.82,
    group: 'Compatti (≤ 12B)',
    hint: 'Veloce · ~3 GB'
  },
  {
    id: 'gemma-4-e4b-q4',
    name: 'Gemma 4 E4B (Q4_K_M)',
    paramsB: 4,
    weightGb: 3.2,
    bandwidthEfficiency: 0.81,
    group: 'Compatti (≤ 12B)',
    hint: 'Leggero · ~3 GB'
  },
  {
    id: 'qwen3-8b-q4',
    name: 'Qwen3 8B (Q4_K_M)',
    paramsB: 8,
    weightGb: 5.2,
    bandwidthEfficiency: 0.8,
    group: 'Compatti (≤ 12B)',
    hint: 'Quotidiano · ~5 GB'
  },
  {
    id: 'gemma-4-12b-q4',
    name: 'Gemma 4 12B (Q4_K_M)',
    paramsB: 12,
    weightGb: 7.6,
    bandwidthEfficiency: 0.79,
    group: 'Compatti (≤ 12B)',
    hint: 'Buon compromesso · ~8 GB'
  },
  {
    id: 'gpt-oss-20b-q4',
    name: 'gpt-oss-20b (Q4_K_M)',
    paramsB: 20,
    weightGb: 12.2,
    bandwidthEfficiency: 0.78,
    group: 'Media taglia (20B–32B)',
    hint: 'Media taglia · ~12 GB'
  },
  {
    id: 'gemma-4-26b-a4b-q4',
    name: 'Gemma 4 26B A4B (MoE Q4_K_M)',
    paramsB: 26,
    weightGb: 15.8,
    bandwidthEfficiency: 0.8,
    group: 'Media taglia (20B–32B)',
    hint: 'MoE agile · ~16 GB'
  },
  {
    id: 'gemma-4-31b-q4',
    name: 'Gemma 4 31B (Q4_K_M)',
    paramsB: 31,
    weightGb: 19.0,
    bandwidthEfficiency: 0.76,
    group: 'Media taglia (20B–32B)',
    hint: 'Alta qualità · ~19 GB'
  },
  {
    id: 'deepseek-r1-distill-llama-70b-q4',
    name: 'DeepSeek-R1-Distill-Llama-70B (Q4_K_M)',
    paramsB: 70,
    weightGb: 42.5,
    bandwidthEfficiency: 0.72,
    group: 'Grandi / Offload (70B+)',
    hint: 'Ragionamento pesante · ~43 GB'
  },
  {
    id: 'gpt-oss-120b-q4',
    name: 'gpt-oss-120b (Q4_K_M)',
    paramsB: 120,
    weightGb: 66.0,
    bandwidthEfficiency: 0.73,
    group: 'Grandi / Offload (70B+)',
    hint: 'Workstation / Offload · ~66 GB'
  }
]