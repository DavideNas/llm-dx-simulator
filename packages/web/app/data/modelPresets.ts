import type { ModelGroup, ModelSpec } from '~/types/simulator'
import modelsJson from '~/data/models.json'

export const modelGroups: ModelGroup[] = [
  'Preset storici',
  'Compatti (≤ 12B)',
  'Compact / Edge',
  'Media taglia (20B–32B)',
  'Open Weights',
  'MoE / Agentic',
  'Grandi / Offload (70B+)'
]

export const modelPresets: ModelSpec[] = modelsJson as ModelSpec[]