# SSS Cleaner

Unsupervised cleaning of contaminated side-scan sonar (SSS) images, and domain-adaptive ship synthesis from the
cleaned crops. ML 2026 Fall term project.

**Project page:** https://jungtaekim02.github.io/SSS_cleaner/ (served from `docs/`)

> Status: prototype. The page shows real intermediate results of the current pipeline for a few showcase images;
> methods and numbers will change while the experiments are finished.

## What the page shows

- **Cleaning explorer** – pick a contaminated image and step through palette-curve estimation (3-D RGB view),
  seeded DBSCAN along the curve, per-pixel features, feature space and clean-sonar clustering, the novelty score with
  a live threshold slider, the final mask and the restoration (before/after slider).
- **Synthesis explorer** – pick a ship chip to see the seabed-GMM ship/shadow matte, then select several
  AI4Shipwrecks backgrounds to see placement, structure, learned target-sensor detail and the composite for each.
- **Results** – downstream detector numbers (prototype).

## Repository layout

```
docs/                  GitHub Pages site (static)
  index.html, static/  page, style, script (vanilla JS + Plotly from CDN)
  data/                pre-computed showcase results (images + JSON) written by tools/build_page_data.py
tools/
  build_page_data.py   runs the pipeline on the showcase images and writes docs/data
```

The page cannot run Python, so every intermediate result is pre-computed. The page reads the list of steps from the
JSON files, so pipeline steps can be changed in `tools/build_page_data.py` without editing the HTML.

## Rebuilding the page data

```bash
python tools/build_page_data.py all      # or: detect | synth | teaser
```

(The prototype imports the experiment code from `../experiments`; this will point to the package in this repository
once the code is added.)

Preview locally:

```bash
python -m http.server 8000 --directory docs
```

## Data

Showcase images are taken from public SSS datasets (SeabedObjects-KLSG, SCTD, sssimages, AI4Shipwrecks, …). All rights
remain with their authors; check each dataset's license before redistributing.
