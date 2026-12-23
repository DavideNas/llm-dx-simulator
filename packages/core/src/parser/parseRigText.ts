export interface ParsedRigResult {
  raw: string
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
  }
  warnings: string[]
}

export function parseRigText(input: string): ParsedRigResult {
  const cleaned = input
    .replace(/[™®]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

  const warnings: string[] = []
  const isLaptop = /\b(laptop|notebook|p16|proart|zephyrus|macbook|thinkpad|rog)\b/i.test(cleaned)

  const cpuMatch = cleaned.match(/\b((?:AMD\s+)?Ryzen(?:\s+AI)?\s+[0-9A-Z\s-]+?)(?=\s+\d{1,3}\s?GB|\s+(?:GeForce|Radeon|RTX|Arc|Apple)\b|$)/i)
  const gpuMatch = cleaned.match(/\b((?:NVIDIA\s+)?(?:GeForce\s+)?RTX\s+[0-9]{3,4}(?:\s+Ti)?(?:\s+SUPER)?|Apple\s+M[1-9](?:\s+(?:Pro|Max|Ultra))?|RX\s+[0-9]{4}(?:\s+XT)?)/i)
  const ramMatch = cleaned.match(/\b(8|16|24|32|48|64|96|128|192|256|512)\s?GB\b/i)
  const storageMatch = cleaned.match(/\b(256|512)\s?GB\b|\b([1248])\s?TB\b/i)

  const storageGb = storageMatch
    ? storageMatch[2]
      ? Number(storageMatch[2]) * 1024
      : Number(storageMatch[1])
    : undefined

  if (gpuMatch && isLaptop) {
    warnings.push('GPU rilevata su profilo laptop: verifica VRAM e TGP/banda effettiva rispetto alla controparte desktop.')
  }
  if (!ramMatch) {
    warnings.push('Quantità di RAM non rilevata nel testo.')
  }

  return {
    raw: cleaned,
    cpuQuery: cpuMatch?.[1]?.trim(),
    gpuQuery: gpuMatch?.[1]?.trim(),
    ramGb: ramMatch ? Number(ramMatch[1]) : undefined,
    storageGb,
    isLaptop,
    matchedIds: {},
    warnings
  }
}