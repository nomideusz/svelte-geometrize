# @nomideusz/svelte-geometrize

[![npm](https://img.shields.io/npm/v/@nomideusz/svelte-geometrize)](https://www.npmjs.com/package/@nomideusz/svelte-geometrize) [![license](https://img.shields.io/npm/l/@nomideusz/svelte-geometrize)](https://github.com/nomideusz/svelte-geometrize/blob/main/LICENSE)

![A photo's shapes sharpening in fit order, then the photo crossfading in](https://raw.githubusercontent.com/nomideusz/svelte-geometrize/main/media/reveal.webp)

Geometric image placeholders for Svelte 5 — instead of a blur, triangles resolve into the photo while it loads, [geometrize.co.uk](https://www.geometrize.co.uk/)-style.

**[Live demo → svelte.zaur.app/geometrize](https://svelte.zaur.app/geometrize)** · In production on [szkolyjogi.pl](https://szkolyjogi.pl), where 700+ listing heroes paint an instant geometric preview of the photo while it loads (open any school page, e.g. [this one](https://szkolyjogi.pl/krakow/szkola-jogi-na-debnikach-w-krakowie) — hard-refresh to replay), on [kurcz.pl](https://kurcz.pl), and on [zaur.app](https://zaur.app/?r=readme-svelte-geometrize#shapes), whose screenshots do the same (a switch there holds the whole page at its triangles).

The expensive shape fitting (hill-climbing, via [geometrizejs](https://www.npmjs.com/package/geometrizejs)) runs **at build time** and emits a small ordered shape list (~1–3 KB raw, far less gzipped). Because geometrize is iterative — shape 1 is the dominant region, shape 100 is fine detail — replaying the shapes in fit order makes the placeholder visibly *sharpen* until the real image takes over, cut into the same shapes. The runtime component is tiny and dependency-free (`sharp` is an optional peer for the Node / Vite / CLI half only).

## Install

```bash
pnpm add @nomideusz/svelte-geometrize
# only needed for the Vite plugin, Node API, or CLI:
pnpm add -D sharp
```

## Usage

Register the Vite plugin (build-time half):

```ts
// vite.config.ts
import { geometrize } from '@nomideusz/svelte-geometrize/vite';

export default defineConfig({
	plugins: [geometrize(), sveltekit()]
});
```

Then in a component:

```svelte
<script lang="ts">
	import { GeometrizedImage } from '@nomideusz/svelte-geometrize';
	import placeholder from './photo.jpg?geometrize';
	import src from './photo.jpg';
</script>

<GeometrizedImage {placeholder} {src} alt="Sunset over mountains" revealMs={850} loading="lazy" />
```

For typed `?geometrize` imports, either copy the declarations into `app.d.ts` or reference the shipped ambient types:

```ts
/// <reference types="@nomideusz/svelte-geometrize/client" />
```

## Options

Plugin-wide defaults via `geometrize({ ... })`, per-image overrides via query params:

```
./photo.jpg?shapes=150&alpha=160&maxSize=160&shapeTypes=triangle,ellipse&seed=1&geometrize
```

Param order doesn't matter to the plugin, but keeping `geometrize` last lets the `*&geometrize` module declaration type these imports.

A **preset** is a named look, for when you'd rather pick one than tune the knobs:

```
./photo.jpg?preset=soft&geometrize
```

| Preset | Shapes | Alpha |
| --- | --- | --- |
| `triangles` | triangle | 128 — the default look |
| `low-poly` | triangle | 255 |
| `soft` | rotated-ellipse | 96 |
| `mosaic` | rectangle | 255 |
| `bubbles` | circle | 200 |
| `collage` | rotated-rectangle | 230 — torn paper |
| `threads` | quadratic-bezier | 255 — drawn in lines; made for `reveal="draw"` |

Three more don't stack shapes, they **tile** the picture, with the tiles gathered where the detail is:

| Preset | Layout | Look |
| --- | --- | --- |
| `mesh` | `mesh` | Triangles that share their edges and leave no gaps: crisp low-poly |
| `stained-glass` | `cells` | Coloured cells between dark leads |
| `halftone` | `dots` | A grid of dots, bigger where the picture stands out from the paper. Coarse at 100; try `shapes=180` |

Tiles fit faster than stacked shapes and store in the same format, so whatever already reads your placeholders draws them. `takeShapes` on a tiled one gives a part of the mosaic, not a coarser picture.

A preset named on the import beats the plugin-wide `shapeTypes` / `alpha` / `layout`; set any of them on the import itself and yours wins. `PRESETS` is exported from every entry.

| Option | Default | Meaning |
| --- | --- | --- |
| `shapes` | `100` | Max shapes to fit — more detail, bigger payload |
| `shapeTypes` | `['triangle']` | Any of `rectangle`, `rotated-rectangle`, `triangle`, `ellipse`, `rotated-ellipse`, `circle`, `line`, `quadratic-bezier` |
| `alpha` | `128` | Shape opacity, 0–255 |
| `layout` | `'free'` | `free` fits overlapping shapes; `mesh`, `cells` and `dots` tile the picture, and ignore `shapeTypes`, `candidateShapesPerStep` and `targetScore` |
| `preset` | — | A named look (see above) |
| `maxSize` | `128` | Longest edge the image is downscaled to before fitting (the SVG scales back up losslessly) |
| `candidateShapesPerStep` | `50` | Fit quality vs. build speed |
| `shapeMutationsPerStep` | `100` | Fit quality vs. build speed |
| `seed` | `1` | PRNG seed for reproducible fits (`false` = non-deterministic) |
| `targetScore` | — | Stop early once approximation score ≤ this (lower = closer) |
| `cacheDir` | `node_modules/.cache/svelte-geometrize` | Persistent disk cache (plugin only); `false` disables |

Fits are cached on disk by **file content hash + resolved options**, so clean rebuilds skip already-fitted images. Concurrent loads of the same key coalesce.

## Effects

```svelte
<GeometrizedImage {placeholder} {src} alt="…" reveal="swirl" handoff="flip" from="top" />
```

All optional. Left alone, the shapes fade in and the photo opens through them.

**`reveal`** — how each shape arrives:

| `reveal` | Each shape |
| --- | --- |
| `fade` | Fades in (default) |
| `none` | Is simply there; the photo then waits for nothing |
| `pop` | Scales up in place |
| `scatter` | Flies in, each from its own direction |
| `draw` | Its outline is traced, then it fills |
| `unfold` | Opens like folded paper |
| `burst` | Flies out of one point |
| `swirl` | Spirals in around one point |
| `drop` | Falls into place |

**`handoff`** — how the photo takes over once it has loaded:

| `handoff` | The photo |
| --- | --- |
| `open` | Opens through the shapes, smallest first, then fills the gaps between them (default) |
| `flip` | Is on the other side of the shapes: each one turns over to show its piece |
| `assemble` | Flies in, in shape-sized pieces |
| `fade` | Fades in over the shapes: the lightest, for a page with dozens of photos |

**`from`** — where the reveal and the handoff start, spreading from there: `'center'`, `'left'`, `'right'`, `'top'`, `'bottom'`, or a point as fractions, such as `[0.3, 0.7]` for a face. By default both follow fit order. `burst` and `swirl` turn around this point too, or around the centre.

**`idle`** — what the shapes do if the photo still isn't there after the reveal: `'shimmer'` passes a wave through them, `'drift'` floats them. Default `'none'`. It pauses off screen and stops when the photo lands. It redraws the shapes for as long as it runs, so save it for one or two large photos. Without a `src` it never stops, and motion that runs past five seconds needs a way to pause it ([WCAG 2.2.2](https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html)).

### The best effects for a photo

`effectsFor` reads the placeholder and picks a `reveal`, a `handoff` and a `from` that suit it:

```svelte
<script>
  import { GeometrizedImage, effectsFor } from '@nomideusz/svelte-geometrize';
</script>

<GeometrizedImage {placeholder} {src} alt="…" {...effectsFor(placeholder)} />
```

The fit spends its small, strong shapes on whatever stands out, so they say where the subject is, and the effects start there:

| The picture | Its effects |
| --- | --- |
| One clear subject | `burst` out of it, then `flip` |
| A row of people, a horizon | `unfold` along it, then `flip` |
| A busy scene | `drop` into place, then `flip` |
| A quiet picture | `fade`, then `open` |
| Drawn in lines (`threads`) | `draw`, then `open` |

It needs no photo and no new fit, so it works on placeholders you already store, on the server or in the browser, in well under a millisecond. Props after the spread win: `{...effectsFor(placeholder)} handoff="open"`. It judges by colour and size and doesn't recognise faces, so for a photo that matters, look at what it picked. With one flat colour, or a placeholder stored before 0.7, it picks nothing and you get the defaults.

For your own animation outside the component, `distancesFrom(placeholder, from)` says how far each shape is from that start, 0–1, in the order of `shapeFragments`.

### A quiet page

A page people come to read, or one with many photos, may want none of this. Melt the shapes into soft colour and let the photo come up through it:

```svelte
<GeometrizedImage {placeholder} {src} alt="…" reveal="none" handoff="fade" soften={2} fadeDuration={600} />
```

Nothing moves, and the placeholder looks like the same photo out of focus, so on a fast connection the change is barely noticeable. It's the quickest too: the photo starts to show as soon as it has loaded.

### What they need

`from`, `burst`, `swirl`, `flip` and `assemble` need to know where each shape is, which placeholders stored before 0.7 don't say: run those through `compactPlaceholder` once, or they keep to the default handoff.

With `prefers-reduced-motion` none of this moves: the finished shapes are there at once and the photo replaces them.

### Timing and other props

| Prop | Default | Meaning |
| --- | --- | --- |
| `revealMs` | — | Total ms until the last shape starts; preferred over `stagger` |
| `stagger` | `15` | Ms between shapes |
| `shapeDuration` | `400` | Ms for one shape to arrive; 550–900 for `draw`, `unfold`, `burst`, `swirl` and `drop` |
| `fadeDuration` | `1300` | Ms for the handoff; 400 for `fade` |
| `soften` | `0` | Blurs the shapes into each other, in % of the box's width. Best with `handoff="fade"`: hard edges ghost through a half-faded photo |
| `objectFit` | `'cover'` | As in CSS. The placeholder crops exactly like the photo, so a box that isn't the photo's shape hands off without a jump |
| `objectPosition` | `'center'` | Keywords, percentages or lengths, not `var()` |

`onload` / `onerror` are forwarded, chained after the internal reveal. All other props go to the `<img>`. Width and height default from the placeholder. The reveal is pure CSS and plays with SSR before hydration. A photo that is ready before it has played waits for the last shape, so a fast load still shows the picture sharpening.

## Node API

```ts
import {
	generatePlaceholder,
	generatePlaceholderFromUrl,
	placeholderToSvg,
	placeholderToDataUri
} from '@nomideusz/svelte-geometrize/node';

const placeholder = await generatePlaceholder('photo.jpg', { shapes: 80, seed: 1 });
const fromCms = await generatePlaceholderFromUrl('https://cdn.example/hero.jpg');
const svg = placeholderToSvg(placeholder);
```

Requires the optional peer `sharp`.

### Browser / worker fitter

```ts
import { fitShapes } from '@nomideusz/svelte-geometrize/fit';

// rgba from canvas getImageData / a worker — no sharp
const placeholder = fitShapes(rgba, width, height, sourceW, sourceH, { shapes: 60 });
```

`placeholderToSvg` / `placeholderToDataUri` are also exported from the root entry (no geometrize/sharp) for CSS backgrounds or og-images. `effectsFor` and `distancesFrom` are in all three entries: a plain Node script can't load the root one, which holds the component.

## CLI

```bash
npx svelte-geometrize photo.jpg -o photo.json
npx svelte-geometrize ./photos --out ./placeholders --shapes 80 --target-score 0.12
npx svelte-geometrize hero.jpg --preset stained-glass
```

## Dynamic images (runtime srcs, DB-stored placeholders)

The Vite plugin covers images known at build time. For photos that live behind an API — CMS content, user uploads, scraped listings — generate the placeholder once at ingest (or in a backfill script) with the Node API / CLI, store the JSON next to the record, and pass it straight to the component. This is how [szkolyjogi.pl](https://szkolyjogi.pl) does its listing heroes:

```ts
import { generatePlaceholder } from '@nomideusz/svelte-geometrize/node';

const bytes = Buffer.from(await (await fetch(photoUrl)).arrayBuffer());
const placeholder = await generatePlaceholder(bytes);
await db.update(listings)
	.set({ photoPlaceholder: JSON.stringify(placeholder) })
	.where(eq(listings.id, id));
```

```svelte
<GeometrizedImage
	placeholder={listing.photoPlaceholder}
	src="/api/photo/{listing.id}"
	alt={listing.name}
	revealMs={900}
/>
```

A placeholder is numbers, not markup: 30 shapes ≈ 800 B raw, 100 ≈ 2.5 KB (a fraction of that gzipped), so inlining it in server-rendered HTML is cheap even for a gallery — the geometric preview paints before the photo's first byte arrives, no layout shift, and `sharp` stays a server-side ingest dependency, never shipped to the client.

### The placeholder format

```json
{ "v": 2, "w": 1600, "h": 1067, "fw": 128, "fh": 85, "bg": "#695346", "a": 0.502,
  "s": "p25,0,24,49,0,37,f29157;p0,12,15,49,0,41,ff9402;…" }
```

`s` lists the shapes in fit order, `;`-separated: a kind letter, integer parameters in the `fw × fh` space, and a 6-hex colour (`p` polygon, `r`/`R` rectangle / rotated, `e`/`E` ellipse / rotated, `c` circle, `l` line, `q` quadratic bézier). `a` is the shared opacity. Helpers for stored placeholders, all browser-safe:

- `shapeCount(p)` — how many shapes it holds.
- `takeShapes(p, n)` — the first `n` shapes: a coarser preview for less bytes, no re-fit (the fit is ordered, so the big regions come first). Store 100, send 30 on a list page and 100 on the detail page.
- `compactPlaceholder(p)` — re-encodes a pre-0.7 placeholder (one SVG string per shape, about 3× the bytes) in this format, for a one-off migration of what you already have stored. Everything still accepts the old format as-is.

## Demo

[svelte.zaur.app/geometrize](https://svelte.zaur.app/geometrize)
