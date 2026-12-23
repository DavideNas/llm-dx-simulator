# 🖥️ Latest Build PC
---

[![CI](https://github.com/<tuo-utente>/<tua-repo>/actions/workflows/ci.yml/badge.svg)](https://github.com/<tuo-utente>/<tua-repo>/actions/workflows/ci.yml)
[![Tests](https://img.shields.io/badge/tests-A%2FB%20smoke%20pending-amber?style=flat-square&logo=vitest)](#stato-attuale)
[![Unit Guards](https://img.shields.io/badge/NaN%20%26%20TDP%20guards-hardened-brightgreen?style=flat-square)](#stato-attuale)

Simulatore e benchmark comparativo A/B per l'**inferenza LLM locale** (Nuxt / Vue 3 / TypeScript), progettato per valutare l'impatto della finestra di contesto (`4K` → `128K`), del regime di memoria (`full-vram`, `hybrid-offload`, `unified`, `cpu-only`), della **KV cache**, del **TTFT**, del **TPS** e dei consumi reali (`W`) evitando valori non validi come `NaNW`.

> 📌 **Stato del progetto:** Motore di calcolo e telemetria stabilizzati per il commit corrente. I database dedicati per **Motherboard**, **PSU** e **Storage** non sono ancora stati implementati.

---

## ✨ Funzionalità principali

- ⚖️ **Confronto A/B tra rig (`Lane A` vs `Lane B`):** affianca configurazioni custom, preset e sistemi unificati sullo stesso modello e contesto.
- 🧠 **Motore di inferenza calibrato (`useInferenceMath.ts`):**
  - Stima dinamica di **KV Cache** e memoria richiesta (`requiredMemoryGb`).
  - Distinzione tra prefill (`promptTokens` / attenzione a contesto saturo) e decode (`contextTokens` / pressione KV cache).
  - Classificazione esplicita del collo di bottiglia (`bottleneckReason`: `compute`, `memory-bandwidth`, `offload-swap`, `oom`).
  - Protezioni numeriche (`finiteOr`) contro `NaN`, `Infinity` e campi mancanti.
- 🛠️ **Rig Builder & Override tecnici (`RigSetupModal.vue`):**
  - Parsing testuale + selezione da DB locale per CPU, GPU, RAM e storage base.
  - Sanitizzazione su input numerici e ripristino automatico su `@blur` per prevenire `NaNW`.
  - Visualizzazione del TDP della CPU selezionata nel modale e gestione conflitti nome / bozze.
- 📡 **Telemetria blindata (`rigTelemetry.ts`):**
  - Normalizzazione di TDP, larghezza di banda e modalità memoria con fallback espliciti.
- 🎞️ **Streaming simulato (`useTokenStreamer.ts`):**
  - Riproduzione visiva di attesa TTFT e ritmo di emissione token.

---

## 🗂️ Struttura dei moduli chiave

```text
app/ (o ~/)
├── composables/
│   ├── useInferenceMath.ts     # Calcolo KV cache, banda effettiva, TPS, TTFT, W e bottleneck
│   └── useTokenStreamer.ts     # Simulazione streaming e timing TTFT/TPS
├── components/
│   └── RigSetupModal.vue       # Modale builder, override tecnici e salvataggio preset
└── utils/
    ├── rigTelemetry.ts         # Derivazione telemetria e guardie TDP/bandwidth
    ├── rigResolver.ts          # Parsing e risoluzione componenti
    └── customPresets.ts        # Persistenza e bozze rig custom
```

---

## 🚧 Stato DB & Limitazioni note

- ❌ **Motherboard DB:** non ancora implementato.
- ❌ **PSU DB:** non ancora implementato (il carico stimato si basa su TDP componenti / override `Load (W)`).
- ⚠️ **Storage DB:** presente solo una copertura minima di base; catalogo completo da completare.
- 🎯 **Focus LLM:** il simulatore resta concentrato sui modelli LLM locali (niente generazione video; eventuale modulo immagini solo in futuro e separato).

---

## 🗺️ Roadmap prossima iterazione

1. **Preset di sistema noti:**
   - 🍎 **Apple Silicon:** Mac mini (es. M4 Pro), Mac Studio (es. M2 Max / M4 Max / M3 Ultra) in modalità `unified`.
   - 🧩 **Workstation / SoC AI:** profili ad alta memoria/banda condivisa.
   - 🖥️ **Desktop diffusi:** configurazioni 16GB–32GB+ VRAM con DDR5 per test `full-vram` vs `hybrid-offload`.
2. **Laptop AI top gamma (`isLaptop: true`):**
   - 💻 **ASUS:** serie ROG Zephyrus / ProArt / Strix.
   - 💻 **MSI:** serie Raider / Stealth / Titan.
3. **Database hardware mancanti:** integrazione progressiva di **Motherboard**, **PSU** e **Storage**.

---

## 🧪 Checklist rapida di validazione A/B

- [ ] Testare **Llama 3.3 70B** a `4K` vs `128K` su un rig `unified` e su uno `hybrid-offload`.
- [ ] Verificare che `Load (W)` non produca mai `NaNW` svuotando gli override nel modale.
- [ ] Controllare che il badge CPU mostri il wattaggio atteso dalla lista e che `bottleneckReason` rispecchi offload/OOM/compute.

---

## 📝 Nota per il commit corrente

```text
feat(simulator): calibrate context inference math and harden rig telemetry

TODO: implement motherboard, PSU and full storage databases.
```