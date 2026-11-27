"""Pre-compute every intermediate result shown on the project page (docs/) -- PROTOTYPE.

GitHub Pages is static, so the page cannot run the pipeline; this script runs it once for a few showcase images and
writes images + JSON that docs/static/app.js renders (3-D colour plots, histograms, threshold slider, step viewers).
The page reads the list of steps from the JSON (data/*/index.json, data/*/<id>/steps.json), so steps can be added,
removed or re-implemented here without touching the HTML.

  detection  per showcase image: palette curve in RGB, tube distance, seeded DBSCAN along the curve, per-pixel
             feature maps, feature space (PCA), clustering (GMM components), novelty score (+ live threshold),
             final mask, restoration
  synthesis  per ship chip: contaminated / cleaned source, palette-curve chip, seabed GMM, ship / shadow matte;
             per (chip, background): placement, structure, learned target detail, composite

It currently imports the experiment code from ../experiments (selfsup_v1, restore_v1, synth_adapt_v2/v3); when the
code moves into this repository only the imports below change.
usage: python tools/build_page_data.py [detect|synth|teaser|pixels|all]
"""
import json
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / 'docs' / 'data'
EXP = ROOT.parent / 'experiments'
for p in ('selfsup_v1', 'sonar_select_v1', 'pipeline_v1', 'restore_v1', 'colormap_library_v6', 'colormap_library_v8',
          'synth_adapt_v1', 'synth_adapt_v2', 'synth_adapt_v3'):
    sys.path.insert(0, str(EXP / p))

MAG = np.array([232, 40, 200]) / 255


def load_module(name, path):
    """two experiment folders both have a core.py -- load each under its own name"""
    import importlib.util
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod
DETECT = [('000006', 'gt1', 'Inset photograph'), ('000122', 'gt1', 'Software screenshot'),
          ('000262', 'gt1', 'Arrows and labels'), ('1162', 'gt2', 'Annotated survey'),
          ('1193', 'gt2', 'Large caption'), ('926', 'gt2', 'UI panel + text')]
CHIPS = [874, 23, 1381, 380, 136, 1068]
N_BG, T_SHIP = 5, 380.


# ---------------------------------------------------------------- io helpers

def save_img(a, path, q=88, max_side=None):
    a = np.clip(a, 0, 1)
    im = Image.fromarray(np.rint(a * 255).astype(np.uint8))
    if max_side and max(im.size) > max_side:
        im.thumbnail((max_side, max_side), Image.LANCZOS)
    path.parent.mkdir(parents=True, exist_ok=True)
    im.save(path, quality=q) if path.suffix == '.jpg' else im.save(path)
    return path.name


def heat(v, lo=None, hi=None, cmap=cv2.COLORMAP_INFERNO):
    lo = np.quantile(v, .01) if lo is None else lo
    hi = np.quantile(v, .995) if hi is None else hi
    u = np.rint(np.clip((v - lo) / max(hi - lo, 1e-9), 0, 1) * 255).astype(np.uint8)
    return cv2.applyColorMap(u, cmap)[..., ::-1] / 255.


def overlay(rgb, m, col=MAG, a=.65):
    o = rgb.copy()
    o[m] = o[m] * (1 - a) + col * a
    return o


def gray3(g):
    return np.repeat(np.clip(g, 0, 1)[..., None], 3, 2)


def dump(obj, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, separators=(',', ':')))


# ---------------------------------------------------------------- detection

def detect_one(name, subset, title):
    import features as F
    import recall_mode as RM
    import run_select as rs
    import run_v6 as v6
    import run_v8 as v8
    import hashlib
    RC = load_module('restore_core', EXP / 'restore_v1' / 'core.py')
    out = DOCS / 'detect' / name
    rgb, gt = rs.load(name, subset)
    H, W = gt.shape
    rec = RM.ANN.get(hashlib.sha256(open(RM.gt_source(name, subset), 'rb').read()).hexdigest())
    boxes = []
    if rec is not None:
        fy, fx = H / rec['height'], W / rec['width']
        boxes = [(b['bbox_xyxy'][0] * fx, b['bbox_xyxy'][1] * fy, b['bbox_xyxy'][2] * fx, b['bbox_xyxy'][3] * fy)
                 for b in rec['boxes']]
    small = F.to_work(rgb)
    h, w = small.shape[:2]
    gts = cv2.resize(gt.astype(np.uint8), (w, h), interpolation=cv2.INTER_NEAREST) > 0
    steps = []

    # 1. palette curve: 3-D points + curve + tube
    cm = F.colour_model(small)
    rep = F.REPS[cm['pick']]
    K = rep['K']
    z = np.expm1(cm['logz'])
    flat = small.reshape(-1, 3)
    idx = np.random.default_rng(0).choice(len(flat), min(len(flat), 3000), replace=False)
    curve = v6.resample(np.asarray(rep['P']), 64)
    dump({'curve': np.round(curve, 4).tolist(),
          'pts': [[*np.round(flat[i], 3).tolist(), int(z.ravel()[i] <= K), int(cm['out_s'].ravel()[i] > 0), int(gts.ravel()[i])]
                  for i in idx],
          'K': K, 'gray': bool(rep['gray']), 'library_size': len(F.REPS)}, out / 'curve.json')
    steps.append({'key': 'curve', 'title': 'Palette curve', 'kind': 'plot3d', 'data': 'curve.json',
                  'text': f"A sonar image is one intensity channel painted with a palette, so clean pixels lie on one "
                          f"black-to-white curve in RGB. The best of {len(F.REPS)} library curves (learned from 320 clean "
                          f"images) is picked by likelihood. Pixels outside its tube (distance > K x sigma) are suspicious."})
    # 2. tube distance + curve position
    steps.append({'key': 'tube', 'title': 'Distance to the curve', 'kind': 'images',
                  'images': [save_img(small, out / 'small.jpg'), save_img(heat(cm['logz']), out / 'logz.jpg'),
                             save_img(gray3(cm['s']), out / 's.jpg')],
                  'captions': ['input (work size)', 'log tube distance (bright = off-palette)', 'curve position s = sonar intensity'],
                  'text': 'Every pixel is projected onto the curve: s is its position (0 = black, 1 = top colour), the '
                          'distance divided by the tube width says how far it is from any palette colour.'})
    # 3. seeded DBSCAN along s
    s = cm['s'].ravel()
    tube_in = z.ravel() <= K
    s_fit = v8.sample(s[tube_in]) if tube_in.sum() > 50 else v8.sample(s)
    _, iv = v8.normal_mask(s, s_fit, F.EPS_S, F.MIN_PTS, True)
    bins = np.linspace(0, 1, 101)
    dump({'edges': bins.tolist(), 'normal': np.histogram(s[tube_in & ~gts.ravel()], bins)[0].tolist(),
          'contam': np.histogram(s[tube_in & gts.ravel()], bins)[0].tolist(),
          'intervals': [[float(a), float(b)] for a, b in iv], 'seed': float(np.median(s[tube_in])) if tube_in.any() else .5,
          'eps': float(F.EPS_S), 'min_pts': int(F.MIN_PTS)}, out / 'dbscan.json')
    steps.append({'key': 'dbscan', 'title': 'Seeded DBSCAN on the curve', 'kind': 'hist', 'data': 'dbscan.json',
                  'images': [save_img(overlay(small, cm['out_s'] > 0), out / 'outs.jpg')],
                  'captions': ['outside the dense stretch (magenta)'],
                  'text': 'In-tube pixels are points on a line (their s). A cluster is grown from the image\'s central '
                          'colour through dense points (DBSCAN rule along s). Colours on the palette that the image does '
                          'not normally use (e.g. pure white text on dark sonar) fall outside the grown interval.'})
    # 4. texture / context features
    X, _ = F.features(small, cm)
    show = ['std7', 'flat7', 'coh5', 'hline', 'logz15', 'out7']
    ims = []
    for n in show:
        v = X[:, F.NAMES.index(n)].reshape(h, w)
        ims.append(save_img(heat(v, cmap=cv2.COLORMAP_VIRIDIS), out / f'feat_{n}.jpg'))
    steps.append({'key': 'features', 'title': 'Per-pixel features', 'kind': 'images', 'images': ims, 'captions': show,
                  'text': f'{len(F.NAMES)} label-free features per pixel: colour-model scores plus texture (speckle '
                          f'variability, flat fills, straight strokes, long UI lines) and neighbourhood context.'})
    # 5. feature space + clustering (global clean-sonar GMM)
    import unsup as U
    Z = U.transform(X, RC.MODEL['stats'])[0]
    gmm = RC.MODEL['gmm']
    comp = gmm.predict(Z).reshape(h, w)
    nov = cv2.blur((-gmm.score_samples(Z)).reshape(h, w).astype(np.float32), (3, 3), borderType=cv2.BORDER_REFLECT)
    sub = Z[idx]
    mu = sub.mean(0)
    _, _, Vt = np.linalg.svd(sub - mu, full_matrices=False)
    P2 = (sub - mu) @ Vt[:2].T
    dump({'pts': [[round(float(P2[j, 0]), 3), round(float(P2[j, 1]), 3), int(gts.ravel()[i]), round(float(nov.ravel()[i]), 2),
                   int(comp.ravel()[i])] for j, i in enumerate(idx)], 'K': int(gmm.n_components)}, out / 'pca.json')
    rng = np.random.default_rng(3)
    pal = rng.uniform(.15, .95, (gmm.n_components, 3))
    steps.append({'key': 'space', 'title': 'Feature space & clustering', 'kind': 'scatter', 'data': 'pca.json',
                  'images': [save_img(pal[comp], out / 'components.jpg')],
                  'captions': [f'most likely of the {gmm.n_components} clean-sonar clusters per pixel'],
                  'text': 'A Gaussian mixture fitted on clean sonar pixels only (no contamination labels) clusters normal '
                          'sonar into components (water column, sand, highlights, shadows, ...). Pixels far from every '
                          'component have a low likelihood.'})
    # 6. novelty score + live threshold (slider on the page)
    lo, hi = float(np.quantile(nov, .01)), float(np.quantile(nov, .995))
    q = np.rint(np.clip((nov - lo) / (hi - lo), 0, 1) * 255).astype(np.uint8)
    Image.fromarray(q).save(out / 'score.png')
    g = str(cm['pick'] in RC.GRAYREP)
    thr = RC.TH[RC.BUDGET][g]
    dump({'lo': lo, 'hi': hi, 'thr': float(thr), 'dilate': 2, 'w': w, 'h': h}, out / 'score.json')
    steps.append({'key': 'score', 'title': 'Novelty score & threshold', 'kind': 'threshold', 'data': 'score.json',
                  'images': [save_img(heat(nov, lo, hi), out / 'score.jpg')], 'base': 'small.jpg',
                  'text': 'Score = -log p(clean sonar). The default threshold flags 15 % of the pixels of clean '
                          'calibration images (recall first: missed contamination is worse than re-painting a little '
                          'sonar). Drag the slider to see the trade-off.'})
    # 7. final mask (box protection) + 8. restoration
    mask, lenient = RC.detect(rgb, boxes)
    bo = overlay(rgb, mask)
    for x0, y0, x1, y1 in boxes:
        cv2.rectangle(bo, (int(x0), int(y0)), (int(x1), int(y1)), (0, .9, 1), 2)
    steps.append({'key': 'mask', 'title': 'Contamination mask', 'kind': 'images',
                  'images': [save_img(bo, out / 'mask.jpg'), save_img(overlay(rgb, gt), out / 'gt.jpg')],
                  'captions': ['detected (cyan = labelled ship box, strict threshold inside)', 'hand-made ground truth'],
                  'metrics': {'recall': float(mask[gt].mean()) if gt.any() else None, 'over': float(mask[~gt].mean())},
                  'text': 'Mask = dilated threshold map. Inside labelled object boxes a strict threshold protects the ship.'})
    res, (y0, y1, x0, x1), hole, st = RC.restore(rgb, mask, boxes, lenient)
    crop = rgb.copy() * .35
    crop[y0:y1, x0:x1] = rgb[y0:y1, x0:x1]
    steps.append({'key': 'restore', 'title': 'Restoration', 'kind': 'compare',
                  'images': [save_img(rgb, out / 'original.jpg'), save_img(res, out / 'restored.jpg')],
                  'extra': [save_img(crop, out / 'cropbox.jpg')],
                  'captions': ['original', 'restored'],
                  'text': f"Border strips that are mostly contamination are cut ({100 * st['cropped_away']:.0f} % of the "
                          f"image), the remaining holes ({100 * st['filled_in_crop']:.0f} % of the kept part) are filled "
                          f"by copying the best-matching 9x9 patches of the same image (exemplar inpainting), so the "
                          f"restored pixels keep the palette and the speckle."})
    dump({'id': name, 'title': title, 'steps': steps}, out / 'steps.json')
    return {'id': name, 'title': title, 'thumb': f'{name}/original.jpg'}


# ---------------------------------------------------------------- synthesis

def synth_all():
    import zlib
    K = load_module('synth_core', EXP / 'synth_adapt_v3' / 'core.py')
    import chips as CH
    import demo_matting as DM
    import demo_sr as SR
    G, C = K.G, K.C
    out = DOCS / 'synth'
    cidx = C.cont_index()
    rows = {r['unified_id']: r for r in C.META}
    srcs = K.prepare_sources([i for i in CHIPS], out.parent.parent.parent / 'tools' / '.cache_sources.pkl')
    dicts = K.load_dicts()
    chips = []
    for i in CHIPS:
        if i not in srcs:
            print('chip', i, 'fails the matte gate -- skipped')
            continue
        c, s = G.CHIPS[i], srcs[i]
        d = out / 'chips' / str(i)
        row = rows[c['uid']]
        raw, rb, _ = CH.load_version(row, cidx, 'raw')
        cl, cb, contaminated = CH.load_version(row, cidx, 'clean')
        bx = lambda img, b: cv2.rectangle(img.copy(), (int(b[0]), int(b[1])), (int(b[2]), int(b[3])), (1, .2, .2), max(2, img.shape[1] // 250))  # noqa: E731
        a, b = G.chip_array(i, 'clean_curve'), list(c['clean_curve']['box'])
        ll, thr, _, _, _, ring = DM.matte(a, b)
        hi, sh, alpha, _ = K.matte_bounded(a, b)
        ov = gray3(a)
        ov[hi] = ov[hi] * .3 + np.array([1, .2, .2]) * .7
        ov[sh] = ov[sh] * .3 + np.array([.2, .5, 1]) * .7
        v = np.log(np.clip(s['M2']['a'][s['M2']['alpha'] > .5], 1e-4, None) / max(s['M2']['level'], 1e-3))
        s['L99'] = float(np.quantile(v, .99)) if v.size else 0.
        steps = [{'key': 'source', 'title': 'Source image', 'kind': 'images',
                  'images': [save_img(bx(raw, rb[c['box_index']]), d / 'raw.jpg', max_side=640),
                             save_img(bx(cl, cb[c['box_index']]), d / 'clean.jpg', max_side=640)],
                  'captions': ['as published' + (' (contaminated)' if contaminated else ''), 'after detection + restoration'],
                  'text': 'Ship chips come from the labelled crop datasets; contaminated images are cleaned first.'},
                 {'key': 'chip', 'title': 'Palette-curve chip', 'kind': 'images',
                  'images': [save_img(gray3(a), d / 'chip.jpg'), save_img(heat(np.clip(ll, thr - 15, None)), d / 'll.jpg')],
                  'captions': ['curve position s (sonar intensity)', 'seabed GMM log-likelihood (dark = not seabed)'],
                  'text': 'The surroundings of the labelled box are a free sample of this chip\'s seabed: a 2-component '
                          'GMM on (smoothed intensity, local std) learns it, and pixels it finds improbable are object.'},
                 {'key': 'matte', 'title': 'Ship / shadow matte', 'kind': 'images',
                  'images': [save_img(ov, d / 'matte.jpg'), save_img(gray3(alpha), d / 'alpha.jpg')],
                  'captions': ['red = ship highlight, blue = acoustic shadow', 'soft alpha that is pasted'],
                  'text': 'Components touching the box are kept, holes filled, and dark regions attached to the object '
                          '(bounded) are added as shadow; the foreign seabed of the chip is never pasted.'}]
        dump({'id': i, 'steps': steps}, d / 'steps.json')
        chips.append({'id': i, 'title': f"{c['source']} #{i}", 'thumb': f'chips/{i}/chip.jpg', 'side': s['side']})
    # backgrounds: AI4S tiles without ships, varied seabed
    rng = np.random.default_rng(11)
    bgs = []
    rows_bg = [r for r in C.ai4s_rows() if not C.unified_boxes(r['unified_id'], 1, 1)]
    tried = 0
    while len(bgs) < N_BG and tried < 200:
        tried += 1
        r = rows_bg[rng.integers(len(rows_bg))]
        tl = C.tiles_of(int(r['image_height']))
        y0, x0 = tl[rng.integers(len(tl))]
        tile = G.tile_of({'uid': r['unified_id'], 'y0': y0, 'x0': x0})
        if min(tile.shape) < 864 or G.sonar_area(tile).mean() < .6 or any(b['uid'] == r['unified_id'] for b in bgs):
            continue
        key = f"{r['unified_id']}_{y0}_{x0}"
        save_img(gray3(tile), out / 'bgs' / f'{key}.jpg', max_side=512)
        bgs.append({'id': key, 'uid': r['unified_id'], 'y0': y0, 'x0': x0, 'thumb': f'bgs/{key}.jpg'})
    # composites for every (chip, background) pair
    for c in chips:
        s = srcs[c['id']]
        for bg in bgs:
            tile = G.tile_of({'uid': bg['uid'], 'y0': bg['y0'], 'x0': bg['x0']})
            want = 'left' if bg['x0'] == 0 else 'right'
            valid = G.sonar_area(tile)
            H, W, bh = K.footprint(s['M2'], s['side'], want, T_SHIP)
            lm = cv2.blur(tile, (15, 15))
            r2 = np.random.default_rng(zlib.crc32(f"{c['id']}|{bg['id']}".encode()))
            locs = [l for l in (G.place(valid, np.zeros(tile.shape, bool), H, W, r2) for _ in range(40)) if l]
            if not locs:
                continue
            y, x = min(locs, key=lambda l: np.subtract(*np.quantile(lm[l[0]:l[0] + H, l[1]:l[1] + W], [.9, .1])))
            cy, cx = y + (bh[1] + bh[3]) / 2, x + (bh[0] + bh[2]) / 2
            st = render_steps(K, SR, tile, s, want, T_SHIP, cy, cx, dicts, r2)
            d = out / 'pairs' / f"{c['id']}__{bg['id']}"
            pl = gray3(tile)
            pl[valid] = pl[valid] * .7 + np.array([.1, .8, .6]) * .3
            cv2.rectangle(pl, (x, y), (x + W, y + H), (1, .2, .2), 4)
            zy0, zy1, zx0, zx1 = max(0, y - 40), min(864, y + H + 40), max(0, x - 40), min(864, x + W + 40)
            dump({'meta': st['meta'], 'images': {
                'place': save_img(pl, d / 'place.jpg', max_side=512),
                'structure': save_img(gray3(st['U']), d / 'structure.jpg', max_side=420),
                'detail': save_img(heat(st['D'], -1.5, 1.5, cv2.COLORMAP_TWILIGHT_SHIFTED), d / 'detail.jpg', max_side=420),
                'final': save_img(gray3(st['tile']), d / 'final.jpg', max_side=512),
                'zoom': save_img(gray3(st['tile'][zy0:zy1, zx0:zx1]), d / 'zoom.jpg', max_side=420)}}, d / 'pair.json')
    pairs = sorted(x.name for x in (out / 'pairs').iterdir() if (x / 'pair.json').exists())
    dump({'chips': chips, 'bgs': bgs, 'T': T_SHIP, 'pairs': pairs,
          'pair_steps': [{'key': 'place', 'title': 'Placement', 'text': 'sonar area (green) and the most homogeneous seabed spot; shadow turned away from the nadir'},
                         {'key': 'structure', 'title': 'Structure', 'text': 'chip despeckled (Lee) and enlarged: what the object looks like without sensor detail'},
                         {'key': 'detail', 'title': 'Learned detail', 'text': 'high-frequency detail copied from unlabeled AI4Shipwrecks examples by kNN (example-based super-resolution)'},
                         {'key': 'final', 'title': 'Composite', 'text': 'contrast mapped to the target seabed, ship + shadow alpha-blended'},
                         {'key': 'zoom', 'title': 'Zoom', 'text': 'native resolution around the object'}]},
         out / 'index.json')


def render_steps(K, SR, tile, src, want, T, cy, cx, dicts, rng):
    """synth_adapt_v3.core.render with the intermediates kept (structure U, learned detail D) + the v4 contrast rule"""
    s2 = src['M2']
    a, al, se, b, f, (hl, wl), bh = K.geometry(s2, src['side'], want, T)
    H, W = hl * f, wl * f
    y, x = int(round(cy - (bh[1] + bh[3]) / 2)), int(round(cx - (bh[0] + bh[2]) / 2))
    a_lr = np.clip(cv2.resize(a, (wl, hl), interpolation=cv2.INTER_AREA if hl < a.shape[0] else cv2.INTER_LANCZOS4), 0, None)
    se_lr = cv2.resize(se.astype(np.uint8), (wl, hl), interpolation=cv2.INTER_NEAREST) > 0
    w_, h_ = bh[2] - bh[0], bh[3] - bh[1]
    reg = tile[max(0, int(y - .3 * h_)):int(y + H + .3 * h_), max(0, int(x - .3 * w_)):int(x + W + .3 * w_)]
    lvl = float(np.median(reg[reg > .02])) if (reg > .02).sum() > 50 else .3
    Hh = float(np.clip(max(rng.uniform(.75, .92), 1.2 * lvl), 0, .97))
    gamma = float(np.clip(np.log(Hh / lvl) / src['L99'], .3, 1.) if src['L99'] > 1e-3 else 1.)
    a_h = lvl * np.power(np.clip(a_lr, 1e-4, None) / max(s2['level'], 1e-3), gamma)
    cu2 = SR.speckle_var(np.clip(a_h, 1e-4, None), se_lr if se_lr.sum() >= 20 else np.ones_like(se_lr))
    if f >= 3:
        a_h = cv2.GaussianBlur(a_h, (0, 0), .25 * f)
    U = SR.structure(np.clip(a_h, 0, None), cu2, (H, W))
    D = SR.synthesize(U, f, dicts[f])
    obj = np.clip(np.exp(U + D) - SR.EPS, 0, 1)
    alpha = np.clip(cv2.resize(al, (W, H), interpolation=cv2.INTER_LINEAR), 0, 1)
    t = tile.copy()
    ty0, tx0, ty1, tx1 = max(0, y), max(0, x), min(864, y + H), min(864, x + W)
    sy, sx = ty0 - y, tx0 - x
    o, a2 = obj[sy:sy + ty1 - ty0, sx:sx + tx1 - tx0], alpha[sy:sy + ty1 - ty0, sx:sx + tx1 - tx0]
    t[ty0:ty1, tx0:tx1] = a2 * o + (1 - a2) * t[ty0:ty1, tx0:tx1]
    return {'U': np.clip(np.exp(U) - SR.EPS, 0, 1), 'D': D, 'tile': t,
            'meta': {'T': T, 'f': f, 'gamma': round(gamma, 3), 'seabed_level': round(lvl, 3)}}


# ---------------------------------------------------------------- pixel-space animations (page hero figures)

def r3(a):
    return [round(float(v), 3) for v in np.ravel(a)]


def pixels_detect(name, subset, n_pts=3500):
    """sampled pixels with their position in every space the detector passes through: image grid, RGB, (curve
    position s, tube distance), 2-D PCA of the feature vector, GMM cluster, novelty, final mask"""
    import features as F
    import recall_mode as RM
    import run_select as rs
    import run_v6 as v6
    import run_v8 as v8
    import unsup as U
    import hashlib
    RC = load_module('restore_core', EXP / 'restore_v1' / 'core.py')
    rgb, gt = rs.load(name, subset)
    H, W = gt.shape
    rec = RM.ANN.get(hashlib.sha256(open(RM.gt_source(name, subset), 'rb').read()).hexdigest())
    boxes = [] if rec is None else [(b['bbox_xyxy'][0] * W / rec['width'], b['bbox_xyxy'][1] * H / rec['height'],
                                     b['bbox_xyxy'][2] * W / rec['width'], b['bbox_xyxy'][3] * H / rec['height']) for b in rec['boxes']]
    small = F.to_work(rgb)
    h, w = small.shape[:2]
    gts = cv2.resize(gt.astype(np.uint8), (w, h), interpolation=cv2.INTER_NEAREST).ravel() > 0
    cm = F.colour_model(small)
    rep = F.REPS[cm['pick']]
    s = cm['s'].ravel()
    logz = cm['logz'].ravel()
    tube_in = np.expm1(logz) <= rep['K']
    s_fit = v8.sample(s[tube_in]) if tube_in.sum() > 50 else v8.sample(s)
    _, iv = v8.normal_mask(s, s_fit, F.EPS_S, F.MIN_PTS, True)
    X, _ = F.features(small, cm)
    Z = U.transform(X, RC.MODEL['stats'])[0]
    gmm = RC.MODEL['gmm']
    comp = gmm.predict(Z)
    nov = cv2.blur((-gmm.score_samples(Z)).reshape(h, w).astype(np.float32), (3, 3), borderType=cv2.BORDER_REFLECT).ravel()
    mask, _ = RC.detect(rgb, boxes)
    ms = cv2.resize(mask.astype(np.uint8), (w, h), interpolation=cv2.INTER_NEAREST).ravel() > 0
    rng = np.random.default_rng(0)
    idx = rng.choice(h * w, min(h * w, n_pts), replace=False)
    sub = Z[idx]
    mu = sub.mean(0)
    _, _, Vt = np.linalg.svd(sub - mu, full_matrices=False)
    V2 = Vt[:2]
    P2 = (sub - mu) @ V2.T
    used = np.bincount(comp, minlength=gmm.n_components) / comp.size
    comps = []
    for k in np.argsort(-used):
        if used[k] < .01:
            break
        m2 = (gmm.means_[k] - mu) @ V2.T
        c2 = V2 @ gmm.covariances_[k] @ V2.T
        comps.append({'k': int(k), 'share': round(float(used[k]), 3), 'm': r3(m2), 'c': r3(c2)})
    g = str(cm['pick'] in RC.GRAYREP)
    yy, xx = np.divmod(idx, w)
    out = {'w': w, 'h': h, 'n': int(len(idx)), 'K': float(np.log1p(rep['K'])), 'gray': bool(rep['gray']),
           'curve': [r3(c) for c in v6.resample(np.asarray(rep['P']), 64)],
           'intervals': [[float(a), float(b)] for a, b in iv], 'seed': float(np.median(s[tube_in])) if tube_in.any() else .5,
           'thr': float(RC.TH[RC.BUDGET][g]), 'n_components': int(gmm.n_components), 'comps': comps,
           'x': r3(xx / w), 'y': r3(yy / h), 'rgb': [int(v) for v in np.rint(small.reshape(-1, 3)[idx] * 255).ravel()],
           's': r3(s[idx]), 'z': r3(logz[idx]), 'pc': r3(P2), 'comp': [int(c) for c in comp[idx]], 'nov': r3(nov[idx]),
           'gt': [int(v) for v in gts[idx]], 'mask': [int(v) for v in ms[idx]],
           'hist_s': np.histogram(s[tube_in], np.linspace(0, 1, 81))[0].tolist(),
           'hist_nov': {'edges': r3(np.linspace(np.quantile(nov, .005), np.quantile(nov, .995), 61)),
                        'normal': np.histogram(nov[~gts], np.linspace(np.quantile(nov, .005), np.quantile(nov, .995), 61))[0].tolist(),
                        'contam': np.histogram(nov[gts], np.linspace(np.quantile(nov, .005), np.quantile(nov, .995), 61))[0].tolist()},
           'recall': float(ms[gts].mean()) if gts.any() else None, 'flagged': float(ms.mean())}
    d = DOCS / 'detect' / name
    suspect = (~tube_in | (cm['out_s'].ravel() > 0)).reshape(h, w)
    Image.fromarray((suspect * 255).astype(np.uint8)).save(d / 'suspect.png')
    Image.fromarray((ms.reshape(h, w) * 255).astype(np.uint8)).save(d / 'final.png')
    dump(out, d / 'pixels.json')


def pixels_chip(i, n_pts=3000):
    """chip pixels in the seabed-GMM feature space (smoothed intensity, local std): ring = seabed sample, the
    2-component GMM, its likelihood field and the threshold, and the final ship / shadow classes"""
    from sklearn.mixture import GaussianMixture
    import demo_matting as DM
    K = load_module('synth_core', EXP / 'synth_adapt_v3' / 'core.py')
    G = K.G
    a, b = G.chip_array(i, 'clean_curve'), list(G.CHIPS[i]['clean_curve']['box'])
    h, w = a.shape
    X = DM.feats(a).reshape(-1, 2)
    box = K.box_mask(a.shape, b).ravel()
    ring = ~box
    gm = GaussianMixture(2, covariance_type='full', reg_covar=1e-4, random_state=0).fit(X[ring][::3])
    ll = gm.score_samples(X)
    thr = float(np.quantile(ll[ring], .02))
    hi, sh, alpha, _ = K.matte_bounded(a, b)
    cls = np.zeros(h * w, int)
    cls[hi.ravel()] = 1
    cls[sh.ravel()] = 2
    rng = np.random.default_rng(1)
    idx = rng.choice(h * w, min(h * w, n_pts), replace=False)
    lo0, hi0 = np.quantile(X[:, 0], [.002, .998])
    lo1, hi1 = np.quantile(X[:, 1], [.002, .998])
    gx, gy = np.meshgrid(np.linspace(lo0, hi0, 64), np.linspace(lo1, hi1, 48))
    field = gm.score_samples(np.c_[gx.ravel(), gy.ravel()]).reshape(48, 64)
    yy, xx = np.divmod(idx, w)
    out = {'w': w, 'h': h, 'n': int(len(idx)), 'box': [b[0] / w, b[1] / h, b[2] / w, b[3] / h],
           'range': [float(lo0), float(hi0), float(lo1), float(hi1)], 'thr': thr,
           'field': {'nx': 64, 'ny': 48, 'v': r3(np.clip(field, thr - 12, None))},
           'gmm': [{'m': r3(gm.means_[k]), 'c': r3(gm.covariances_[k]), 'w': round(float(gm.weights_[k]), 3)} for k in range(2)],
           'x': r3(xx / w), 'y': r3(yy / h), 'v': r3(a.ravel()[idx]), 'f0': r3(X[idx, 0]), 'f1': r3(X[idx, 1]),
           'ring': [int(v) for v in ring[idx]], 'anom': [int(v) for v in (ll[idx] < thr)], 'cls': [int(v) for v in cls[idx]]}
    dump(out, DOCS / 'synth' / 'chips' / str(i) / 'pixels.json')


# ---------------------------------------------------------------- teaser gif

def teaser():
    frames = []
    d = DOCS / 'detect' / DETECT[0][0]
    for fn in ('original.jpg', 'logz.jpg', 'score.jpg', 'mask.jpg', 'restored.jpg'):
        p = d / fn
        if p.exists():
            im = Image.open(p).convert('RGB')
            im.thumbnail((480, 480))
            canvas = Image.new('RGB', (480, 480), (255, 255, 255))
            canvas.paste(im, ((480 - im.width) // 2, (480 - im.height) // 2))
            frames.append(canvas)
    if frames:
        frames[0].save(DOCS / 'teaser_detect.gif', save_all=True, append_images=frames[1:], duration=1100, loop=0)
    pj = sorted((DOCS / 'synth' / 'pairs').glob('*/pair.json'))
    if pj:
        d = pj[0].parent
        frames = []
        for fn in ('place.jpg', 'structure.jpg', 'detail.jpg', 'final.jpg', 'zoom.jpg'):
            im = Image.open(d / fn).convert('RGB')
            im.thumbnail((480, 480))
            canvas = Image.new('RGB', (480, 480), (255, 255, 255))
            canvas.paste(im, ((480 - im.width) // 2, (480 - im.height) // 2))
            frames.append(canvas)
        frames[0].save(DOCS / 'teaser_synth.gif', save_all=True, append_images=frames[1:], duration=1100, loop=0)


if __name__ == '__main__':
    what = sys.argv[1] if len(sys.argv) > 1 else 'all'
    if what in ('detect', 'all'):
        idx = []
        for n, s, t in DETECT:
            print('detect', n, flush=True)
            idx.append(detect_one(n, s, t))
        dump({'images': idx}, DOCS / 'detect' / 'index.json')
    if what in ('synth', 'all'):
        synth_all()
    if what in ('teaser', 'all'):
        teaser()
    if what in ('pixels', 'all'):
        for n, sub, _ in DETECT:
            print('pixels', n, flush=True)
            pixels_detect(n, sub)
        for i in json.loads((DOCS / 'synth' / 'index.json').read_text())['chips']:
            pixels_chip(i['id'])
