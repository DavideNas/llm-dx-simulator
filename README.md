# 🖥️ LLM DX Simulator (Latest Build PC)
---

[![CI](https://github.com/<tuo-utente>/<tua-repo>/actions/workflows/ci.yml/badge.svg)](https://github.com/<tuo-utente>/<tua-repo>/actions/workflows/ci.yml)
[![Tests](https://img.shields.io/badge/tests-A%2FB%20smoke%20pending-amber?style=flat-square&logo=vitest)](#stato-attuale)
[![Unit Guards](https://img.shields.io/badge/NaN%20%26%20TDP%20guards-hardened-brightgreen?style=flat-square)](#stato-attuale)

Simulatore e benchmark comparativo A/B per l'**inferenza LLM locale** (Nuxt / Vue 3 / TypeScript), progettato per valutare l'impatto della finestra di contesto (`4K` → `262K` a seconda del modello), del regime di memoria (`full-vram`, `hybrid-offload`, `unified`, `cpu-only`), della **KV cache**, del **TTFT**, del **TPS**, dei consumi alla presa (`psuPower.ts`) e delle pipeline agentiche multi-step[cite: 1, 2, 6, 8, 9].

> 📌 **Stato del progetto:** Motore di inferenza, simulazione workflow e replay A/B normalizzati per il commit corrente. I database dedicati per **Motherboard** e **Storage** completo non sono ancora stati completati[cite: 1, 2, 6, 8, 9].

---

## ✨ Funzionalità principali

- ⚖️ **Confronto A/B tra rig (`Lane A` vs `Lane B`):** affianca configurazioni custom, preset e sistemi unificati sullo stesso modello, contesto e pipeline[cite: 8, 9].
- 🧠 **Motore di inferenza calibrato (`composables/useInferenceMath.ts`):**
  - Stima dinamica di **KV Cache**, memoria richiesta (`requiredMemoryGb`) e supporto MoE (`paramsActiveB` / `architecture`)[cite: 2, 8].
  - Penalità di contesa PCIe e `offloadFraction` riviste su `hybrid-offload`, così il confronto con `unified` memory non viene appiattito[cite: 2, 8].
  - Calcolo consumi reali e alla presa (`wallWatts`, `kwhPerHour`, `psuTier`) tramite `psuPower.ts`[cite: 2, 8].
  - Protezioni numeriche (`finiteOr`, `clamp`) contro `NaN`, `Infinity` e campi mancanti[cite: 2, 8].
- 🔄 **Simulatore di pipeline & replay sincronizzato (`utils/workflowSim.ts` & `components/WorkflowLaneView.vue`):**
  - Propagazione del contesto con `carryContextRatio` e ammortamento del prefill sulle iterazioni ripetute dei loop[cite: 1, 6].
  - Replay visivo a velocità esplicita **`10×`**, **`12×`**, **`15×`** (senza compressione forzata a 14s) con ri-schedulazione live al cambio velocità[cite: 6, 8].
  - Vista a circuito (incluso layout `2×2` per pipeline a 4 step), `split` e `output` streaming, con inspector per singolo nodo[cite: 6].
- 🏷️ **Parametri DX & Badge agentici combinabili (`pages/index.vue`):**
  - Baseline di carico `DX_LOAD_FACTOR = 0.6` (rimossa la modalità di carico `Reale`)[cite: 8].
  - Selettore **Effort** (`low`, `medium`, `high`, `extra`, `max`) su token e TTFT[cite: 8].
  - Tre badge indipendenti e combinabili: **Tier pipeline (`L1–L5`)**, **Effort** e **Difficoltà combinata** (matrice 2D)[cite: 8].
- 🛠️ **Rig Builder & Override tecnici (`RigSetupModal.vue`):**
  - Creazione, modifica ed eliminazione di preset custom salvati in locale, con link esterni di ricerca prezzi (`idealo`, `Geizhals`, `Trovaprezzi`)[cite: 8, 9].
- 🎞️ **Streaming simulato (`useTokenStreamer.ts`):**
  - Riproduzione visiva di attesa TTFT e ritmo di emissione token[cite: 8, 9].

---

## 🗂️ Struttura dei moduli chiave

```text
app/ (o ~/)
├── composables/
│   ├── useInferenceMath.ts       # KV cache, banda effettiva, offload, TPS, TTFT e consumi
│   └── useTokenStreamer.ts       # Simulazione streaming e timing TTFT/TPS
├── components/
│   ├── WorkflowLaneView.vue      # Circuito step-by-step, inspector e replay 10x/12x/15x
│   └── RigSetupModal.vue         # Modale builder, override tecnici e salvataggio preset
├── data/
│   ├── hardwarePresets.json      # Preset hardware base
│   ├── modelPresets.ts           # Catalogo modelli e gruppi
│   └── workflowPresets.ts        # Pipeline single-turn, RAG, review, fan-out e loop
├── pages/
│   └── index.vue                 # Controlli A/B, query sync, badge agentici e lane
└── utils/
    ├── workflowSim.ts            # Simulazione step, swap, carry KV e totali Wh/sec
    ├── psuPower.ts               # Efficienza PSU e calcolo wallWatts
    ├── priceLinks.ts             # Link di ricerca componenti
    └── customPresets.ts          # Persistenza rig custom

```

---

## 🚧 Stato DB & Limitazioni note

* ❌ **Motherboard DB:** non ancora implementato.


* ⚠️ **Storage DB:** copertura minima; catalogo completo da espandere.


* ℹ️ **Consumi & PSU:** il tier ATX (`psuTier`) si abilita solo quando almeno una lane utilizza alimentazione ATX discreta.


* 🎯 **Focus LLM:** il simulatore è focalizzato su modelli LLM locali e workflow agentici (niente generazione video/immagini).



---

## 🗺️ Roadmap prossima iterazione

1. **Preset di sistema e laptop AI:** espansione profili `unified` (Apple Silicon / SoC AI) e `hybrid-offload` (`isLaptop: true`).


2. **Database hardware mancanti:** integrazione progressiva di **Motherboard** e catalogo **Storage**.


3. **Test automatici:** smoke test su `useInferenceMath`, `workflowSim` e coerenza dei badge `L1–L5` × `Effort`.



---

## 🧪 Checklist rapida di validazione A/B

* [ ] Confrontare un rig `unified` e un rig `hybrid-offload` su **Multi-Step Dev Loop** (`L5`) e **Research Agent** (`L4`) verificando che i badge restino distinti.


* [ ] Cambiare **Replay** (`10×` → `12×` → `15×`) durante una run e verificare che la durata visiva segua il rapporto con `totalWallSec`.


* [ ] Verificare che svuotando gli override nel modale non compaiano `NaN` o `NaNW`.



---

## 📝 Nota per il commit corrente

```text
fix(sim): normalize offload math, replay speed, and agentic badges
```