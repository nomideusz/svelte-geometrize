<script lang="ts" module>
	let handoffs = 0; // mask ids — the handoff only ever renders in the browser, so a counter is safe
</script>

<script lang="ts">
	import type { HTMLImgAttributes } from 'svelte/elements';
	import type { GeometrizeHandoff, GeometrizeIdle, GeometrizePlaceholder, GeometrizeReveal } from '../core/types.js';
	import { shapeFragments, shapeGroupOpen } from '../core/svg.js';
	import { distancesFrom, originOf, photoPieces, shapeBoxes, type GeometrizeFrom } from '../core/motion.js';

	export interface GeometrizeSource {
		srcset: string;
		type?: string;
		media?: string;
		sizes?: string;
	}

	// how long one shape takes, where nothing is asked for: the ones that travel need longer
	const SHAPE_MS: Record<GeometrizeReveal, number> = {
		none: 0,
		fade: 400,
		pop: 400,
		scatter: 400,
		draw: 900,
		unfold: 550,
		burst: 800,
		swirl: 900,
		drop: 650
	};

	export type GeometrizeObjectFit = 'cover' | 'contain' | 'fill' | 'none' | 'scale-down';

	interface Props extends Omit<HTMLImgAttributes, 'src' | 'alt' | 'class' | 'placeholder'> {
		placeholder: GeometrizePlaceholder;
		src?: string;
		srcset?: string;
		sources?: GeometrizeSource[];
		alt: string;
		/** Class applied to the wrapper element. */
		class?: string;
		/**
		 * How each shape arrives. Default 'fade'. `pop` scales in, `scatter` flies in
		 * from its own direction, `draw` traces its outline and then fills, `unfold`
		 * opens like folded paper, `burst` flies out of one point, `swirl` spirals in
		 * around one, `drop` falls into place. `none`: they are simply there, and the
		 * photo waits for nothing.
		 */
		reveal?: GeometrizeReveal;
		/**
		 * Where the reveal and the handoff start, spreading across the picture from
		 * there: a side, 'center', or a point as fractions, e.g. `[0.3, 0.7]` for a
		 * face. Default: fit order, the picture's big regions first.
		 */
		from?: GeometrizeFrom;
		/**
		 * How the photo takes over once loaded. Default 'open': through the shapes.
		 * `flip` turns each shape over to its piece of the photo, `assemble` flies the
		 * pieces in, `fade` crossfades (the lightest, for a page with many photos).
		 */
		handoff?: GeometrizeHandoff;
		/**
		 * Melts the shapes into each other: a blur, in % of the box's width. 2 looks like
		 * the photo out of focus, which is what a quiet `handoff="fade"` needs — hard
		 * edges ghost through a half-faded photo. Default 0.
		 */
		soften?: number;
		/**
		 * What the shapes do while the photo is still on its way, after the reveal:
		 * `shimmer` passes a wave through them, `drift` floats them. It stops off
		 * screen and when the photo lands. Default 'none'.
		 */
		idle?: GeometrizeIdle;
		/**
		 * Total time (ms) until the last shape starts appearing. Derives per-shape
		 * stagger from the shape count so the reveal spans a fixed budget.
		 * Overrides `stagger` when set.
		 */
		revealMs?: number;
		/** Delay between consecutive shapes appearing, in ms. Default 15. Ignored when `revealMs` is set. */
		stagger?: number;
		/** How long each individual shape takes to arrive, in ms. Default 400; 550–900 for the reveals that travel. */
		shapeDuration?: number;
		/**
		 * How long the photo takes to replace the shapes once loaded, in ms: it opens
		 * through them smallest first, slowing as the big ones open, then fills the
		 * gaps. Default 1300; 400 for `handoff="fade"`.
		 */
		fadeDuration?: number;
		/** object-fit for the photo (and matching SVG preserveAspectRatio). Default 'cover'. */
		objectFit?: GeometrizeObjectFit;
		/**
		 * object-position for the photo, and the placeholder follows it. Keywords,
		 * percentages or lengths (`'top'`, `'30% 70%'`); not `var()`. Default 'center'.
		 */
		objectPosition?: string;
	}

	let {
		placeholder,
		src,
		srcset,
		sources = [],
		alt,
		class: className = '',
		reveal: revealKind = 'fade',
		from,
		handoff: handoffKind = 'open',
		soften = 0,
		idle = 'none',
		revealMs,
		stagger = 15,
		shapeDuration = SHAPE_MS[revealKind] ?? 400,
		fadeDuration = handoffKind === 'fade' ? 400 : 1300,
		objectFit = 'cover',
		objectPosition = 'center',
		onload,
		onerror,
		width,
		height,
		...rest
	}: Props = $props();

	let img: HTMLImageElement | undefined = $state();
	let loaded = $state(false);
	let handoff: { src: string; id: string } | undefined = $state();
	let handoffRunning = $state(false);
	let root: HTMLElement | undefined = $state();
	let offscreen = $state(false);
	let revealToken = 0; // bumped on every src/sources change to cancel a stale pending reveal

	const fragments = $derived(shapeFragments(placeholder));

	const effectiveStagger = $derived(
		revealMs !== undefined
			? Math.max(0, Math.round(revealMs / Math.max(fragments.length - 1, 1)))
			: stagger
	);

	// object-position as the svg's left/top plus a translate by the same percentage
	// of its own size: offset = p·(box − svg), exactly how object-position places the
	// photo. A length offsets as-is (no translate). Centre is the CSS fallback, so
	// it emits nothing.
	const KEYWORD: Record<string, string> = { left: '0%', top: '0%', center: '50%', right: '100%', bottom: '100%' };
	const position = $derived.by(() => {
		let [x = 'center', y = 'center'] = objectPosition.trim().split(/\s+/);
		if (x === 'top' || x === 'bottom' || y === 'left' || y === 'right') [x, y] = [y, x];
		return [x, y].map((v) => {
			const at = KEYWORD[v] ?? v;
			return at === '50%' ? [] : [at, at.endsWith('%') ? `calc(-1 * ${at})` : '0px'];
		});
	});

	const preserveAspectRatio = $derived(
		objectFit === 'contain'
			? 'xMidYMid meet'
			: objectFit === 'fill'
				? 'none'
				: 'xMidYMid slice'
	);

	// A photo that is ready before the reveal has played waits until the last shape
	// has started, so a fast load still shows the picture sharpening. Read off the
	// shapes' own CSS animations: server-rendered, they started before hydration.
	function untilLastShape(from: Element) {
		const svg = from.closest('.geometrize')?.querySelector('svg');
		let wait = 0;
		for (const a of svg?.getAnimations?.({ subtree: true }) ?? []) {
			if ((a as CSSAnimation).animationName?.startsWith('geometrize-idle')) continue;
			const delay = a.effect?.getTiming().delay ?? 0;
			if (typeof a.currentTime === 'number') wait = Math.max(wait, delay - a.currentTime);
		}
		// the reveals that travel need the last shape most of the way in, not just begun
		return SHAPE_MS[revealKind] > 400 ? wait + Math.max(0, shapeDuration - 600) : wait;
	}

	function reveal() {
		const el = img;
		if (!el || !el.complete || el.naturalWidth === 0) return; // not ready / broken → keep placeholder
		const token = revealToken;
		const flip = () => {
			const e2 = img;
			if (token !== revealToken || !e2 || !e2.complete || e2.naturalWidth === 0) return;
			setTimeout(
				() =>
					requestAnimationFrame(() =>
						requestAnimationFrame(() => {
							if (token !== revealToken) return;
							if (handoffKind === 'fade' || matchMedia?.('(prefers-reduced-motion: reduce)').matches) loaded = true;
							else handoff = { src: e2.currentSrc || e2.src, id: `geometrize-${++handoffs}` };
						})
					),
				untilLastShape(e2)
			);
		};
		if (el.decode) el.decode().then(flip, flip);
		else flip();
	}

	function handleLoad(e: Event) {
		reveal();
		onload?.(e as unknown as Parameters<NonNullable<typeof onload>>[0]);
	}

	function handleError(e: Event) {
		loaded = false;
		handoff = undefined;
		onerror?.(e as unknown as Parameters<NonNullable<typeof onerror>>[0]);
	}

	$effect(() => {
		void src;
		void srcset;
		void sources;
		revealToken++;
		loaded = false;
		handoff = undefined;
		handoffRunning = false;
		if (src || srcset || (sources && sources.length > 0)) reveal();
	});

	// Nothing to look at costs nothing: an idle animation never ends on its own.
	$effect(() => {
		if (idle === 'none' || !root || typeof IntersectionObserver === 'undefined') return;
		const io = new IntersectionObserver(([entry]) => (offscreen = !entry.isIntersecting));
		io.observe(root);
		return () => io.disconnect();
	});

	// Each shape carries only its index; the stagger and the scatter direction are
	// worked out in CSS from it, so the inline markup stays the shapes themselves.
	// Effects that need to know where a shape is add its distance or its centre.
	const wrap = (frags: string[], vars: (i: number) => string = () => '') =>
		shapeGroupOpen(placeholder) +
		frags
			.map((frag, i) =>
				// a rotated shape keeps a wrapper: the reveal's CSS transform would
				// replace its own transform attribute
				frag.includes(' transform=')
					? `<g style="--i:${i}${vars(i)}">${frag}</g>`
					: frag.replace(/^<\w+/, `$& style="--i:${i}${vars(i)}"`)
			)
			.join('') +
		`</g>`;
	const boxes = $derived(
		from !== undefined || idle === 'shimmer' || revealKind === 'burst' || revealKind === 'swirl'
			? shapeBoxes(placeholder)
			: undefined
	);
	const shapes = $derived.by(() => {
		let frags = fragments;
		if (revealKind === 'draw') {
			// an outline to trace, in the shape's own colour; pathLength makes every one 1 long
			const line = Math.round(placeholder.fw * 0.35) / 100;
			frags = fragments.map((frag) =>
				frag.replace(/^<\w+/, '$& pathLength="1"').replace(/fill="(#[^"]*)"/, `$& stroke="$1" stroke-width="${line}"`)
			);
		}
		if (!boxes) return wrap(frags);
		const far = from !== undefined || idle === 'shimmer' ? distancesFrom(placeholder, from ?? 'left', false, boxes) : undefined;
		const travels = revealKind === 'burst' || revealKind === 'swirl';
		const [ox, oy] = originOf(placeholder, from);
		return wrap(
			frags,
			(i) =>
				(far ? `;--d:${far[i]}` : '') +
				(travels ? `;--x:${Math.round(ox - boxes[i][0])}px;--y:${Math.round(oy - boxes[i][1])}px` : '')
		);
	});

	// The handoff's own copy of the shapes, browser only: windows in a mask, or
	// pieces painted with the photo. A stored v1 placeholder has no pieces, and
	// opens instead.
	const pieces = $derived(
		handoff && (handoffKind === 'flip' || handoffKind === 'assemble')
			? photoPieces(placeholder, `url(#${handoff.id})`)
			: []
	);
	const takeover = $derived(pieces.length ? handoffKind : 'open');
	const windows = $derived.by(() => {
		if (!handoff) return '';
		// a flip's two sides turn on one clock, so both go by the shape's centre
		const far =
			from !== undefined && boxes ? distancesFrom(placeholder, from, takeover !== 'flip', boxes) : undefined;
		return wrap(pieces.length ? pieces : fragments, far && ((i) => `;--d:${far[i]}`));
	});
	// the piece's paint is in viewBox units; its group is stretched (see shapeGroupOpen)
	const unstretch = $derived(
		`scale(${Math.max(placeholder.fw - 1, 1) / placeholder.fw} ${Math.max(placeholder.fh - 1, 1) / placeholder.fh})`
	);
	const svgMarkup = $derived(
		`<svg viewBox="0 0 ${placeholder.fw} ${placeholder.fh}" preserveAspectRatio="${preserveAspectRatio}" aria-hidden="true">` +
			`<rect width="${placeholder.fw}" height="${placeholder.fh}" fill="${placeholder.bg}"/>` +
			shapes +
			`</svg>`
	);

	// The photo in viewBox units: the box the svg (and the photo) takes, which is the
	// viewBox give or take the fit's rounding — cropped or letterboxed like the svg.
	const photoBox = $derived.by(() => {
		const { fw, fh, w, h } = placeholder;
		const pick = objectFit === 'contain' ? Math.max : Math.min;
		const bw = objectFit === 'fill' ? fw : pick(fw, (fh * w) / h);
		const bh = objectFit === 'fill' ? fh : pick(fh, (fw * h) / w);
		return { x: (fw - bw) / 2, y: (fh - bh) / 2, width: bw, height: bh };
	});

	const intrinsic = $derived(objectFit === 'none' || objectFit === 'scale-down');
	const hasSrc = $derived(!!(src || srcset || sources.length));
	const imgWidth = $derived(width ?? placeholder.w);
	const imgHeight = $derived(height ?? placeholder.h);
</script>

{#snippet photo(mask?: string)}
	<image
		href={handoff?.src}
		{...photoBox}
		preserveAspectRatio={objectFit === 'fill' ? 'none' : 'xMidYMid slice'}
		{mask}
		onload={() => (handoffRunning = true)}
		onerror={() => (loaded = true)}
	/>
{/snippet}

<div
	bind:this={root}
	class="geometrize reveal-{revealKind} fit-{objectFit} {className}"
	class:loaded
	class:from={from !== undefined}
	class:idle={idle !== 'none'}
	class:offscreen
	class:soft={soften > 0}
	class:crossfade={handoffKind === 'fade'}
	class:turning={takeover === 'flip' && handoffRunning}
	class:vertical={from === 'top' || from === 'bottom'}
	style:aspect-ratio="{placeholder.w} / {placeholder.h}"
	style:--geometrize-shape-ms="{shapeDuration}ms"
	style:--geometrize-fade-ms="{fadeDuration}ms"
	style:--geometrize-last={Math.max(fragments.length - 1, 1)}
	style:--geometrize-gap={effectiveStagger}
	style:--geometrize-dist={revealKind === 'scatter' || revealKind === 'drop' || idle === 'drift' || handoffKind === 'assemble'
		? `${placeholder.fw * 0.1}px`
		: undefined}
	style:--geometrize-in={idle === 'none' ? undefined : `geometrize-shape-${revealKind === 'fade' ? 'in' : revealKind}`}
	style:--geometrize-idle={idle === 'none' ? undefined : `geometrize-idle-${idle}`}
	style:--geometrize-soften={soften > 0 ? soften : undefined}
	style:--geometrize-object-fit={objectFit}
	style:--geometrize-object-position={objectPosition}
	style:--geometrize-ratio={placeholder.w / placeholder.h}
	style:--geometrize-w={intrinsic ? `${placeholder.w}px` : undefined}
	style:--geometrize-h={intrinsic ? `${placeholder.h}px` : undefined}
	style:--geometrize-x={position[0][0]}
	style:--geometrize-y={position[1][0]}
	style:--geometrize-tx={position[0][1]}
	style:--geometrize-ty={position[1][1]}
	role={hasSrc ? undefined : 'img'}
	aria-label={hasSrc ? undefined : alt}
	aria-busy={!loaded && hasSrc}
>
	{@html svgMarkup}
	{#if handoff}
		<!-- the photo, cut out by the same shapes in the same order, then the gaps
		     between them; once it is whole the real <img> takes over -->
		<svg
			class="handoff {takeover}"
			class:running={handoffRunning}
			viewBox="0 0 {placeholder.fw} {placeholder.fh}"
			{preserveAspectRatio}
			aria-hidden="true"
			onanimationend={(e) => {
				if ((e.target as Element).classList.contains('geometrize-gaps')) loaded = true;
			}}
		>
			{#if takeover === 'open'}
				<mask id={handoff.id} maskUnits="userSpaceOnUse" {...photoBox}>
					{@html windows}
					<rect class="geometrize-gaps" {...photoBox} />
				</mask>
				{@render photo(`url(#${handoff.id})`)}
			{:else}
				<!-- the gaps fill in under the pieces, which are the same photo -->
				<pattern id={handoff.id} patternUnits="userSpaceOnUse" patternTransform={unstretch} {...photoBox}>
					<g transform="translate({-photoBox.x} {-photoBox.y})">{@render photo()}</g>
				</pattern>
				<image
					class="geometrize-gaps"
					href={handoff.src}
					{...photoBox}
					preserveAspectRatio={objectFit === 'fill' ? 'none' : 'xMidYMid slice'}
					onload={() => (handoffRunning = true)}
					onerror={() => (loaded = true)}
				/>
				{@html windows}
			{/if}
		</svg>
	{/if}
	{#if hasSrc}
		{#if sources.length > 0}
			<picture>
				{#each sources as source (`${source.media}|${source.type}|${source.srcset}`)}
					<source
						srcset={source.srcset}
						type={source.type}
						media={source.media}
						sizes={source.sizes}
					/>
				{/each}
				<img
					bind:this={img}
					{...rest}
					{src}
					{srcset}
					{alt}
					width={imgWidth}
					height={imgHeight}
					class:loaded
					decoding="async"
					onload={handleLoad}
					onerror={handleError}
				/>
			</picture>
		{:else}
			<img
				bind:this={img}
				{...rest}
				{src}
				{srcset}
				{alt}
				width={imgWidth}
				height={imgHeight}
				class:loaded
				decoding="async"
				onload={handleLoad}
				onerror={handleError}
			/>
		{/if}
	{/if}
</div>

<style>
	.geometrize {
		position: relative;
		display: block;
		width: 100%;
		overflow: hidden;
		container-type: size; /* cq units below: the svg takes the box the photo takes */
	}

	/* The placeholder takes the photo's box under object-fit / object-position, so a
	   box that isn't the photo's shape crops both the same way. 100% × 100% is `fill`,
	   and the fallback where cq units don't exist. */
	.geometrize :global(svg) {
		position: absolute;
		left: var(--geometrize-x, 50%);
		top: var(--geometrize-y, 50%);
		translate: var(--geometrize-tx, -50%) var(--geometrize-ty, -50%);
		width: 100%;
		height: 100%;
		display: block;
	}
	.fit-cover :global(svg) {
		width: max(100cqw, 100cqh * var(--geometrize-ratio));
		height: max(100cqh, 100cqw / var(--geometrize-ratio));
	}
	.fit-contain :global(svg) {
		width: min(100cqw, 100cqh * var(--geometrize-ratio));
		height: min(100cqh, 100cqw / var(--geometrize-ratio));
	}
	.fit-none :global(svg) {
		width: var(--geometrize-w);
		height: var(--geometrize-h);
	}
	.fit-scale-down :global(svg) {
		width: min(100cqw, 100cqh * var(--geometrize-ratio), var(--geometrize-w));
		height: min(100cqh, 100cqw / var(--geometrize-ratio), var(--geometrize-h));
	}
	/* The blur eats into the edges of the svg, so it reaches two blurs past the box. */
	.soft :global(svg:not(.handoff)) {
		filter: blur(calc(var(--geometrize-soften) * 1cqw));
		scale: calc(1 + var(--geometrize-soften) * 0.04);
	}

	/* Once the photo is whole, stop painting the placeholder under it — a
	   transparent PNG would otherwise show the shapes through forever. */
	.loaded :global(svg) {
		visibility: hidden;
		transition: visibility 0s 150ms;
	}

	/* Shape i starts at (i/last)^1.6 · last · gap ms: quick through the big shapes,
	   slowing into the detail. */
	.geometrize :global(svg > g > *) {
		transform-box: fill-box; /* scale/translate around each shape's own center, not the SVG origin */
		transform-origin: center;
		--at: calc(
			pow(var(--i) / var(--geometrize-last), 1.6) * var(--geometrize-last) * var(--geometrize-gap) *
				1ms
		);
		animation: geometrize-shape-in var(--geometrize-shape-ms, 400ms) ease-out both;
		animation-delay: var(--at);
	}
	/* …or in step with its distance from where the effect starts, over the same time */
	.from :global(svg > g > *) {
		--at: calc(var(--d) * var(--geometrize-last) * var(--geometrize-gap) * 1ms);
	}
	.reveal-none :global(svg:not(.handoff) > g > *) {
		animation: none;
	}
	.reveal-pop :global(svg > g > *) {
		animation-name: geometrize-shape-pop;
	}
	/* each shape flies in from its own direction, a golden angle past the last one's */
	.reveal-scatter :global(svg > g > *) {
		animation-name: geometrize-shape-scatter;
		--gdx: calc(cos(var(--i) * 2.39996rad) * var(--geometrize-dist));
		--gdy: calc(sin(var(--i) * 2.39996rad) * var(--geometrize-dist));
	}
	/* traced with a dash as long as the outline (pathLength 1), then filled */
	.reveal-draw :global(svg > g > *) {
		animation-name: geometrize-shape-draw;
		animation-timing-function: linear;
		stroke-dasharray: 1 1;
	}
	.reveal-draw :global(svg > g > :is(line, path[fill='none'])) {
		animation-name: geometrize-shape-trace;
		animation-timing-function: ease-in-out;
		--geometrize-in: geometrize-shape-trace;
	}
	/* the outline is only there to be traced: gone at rest, reduced motion included */
	.reveal-draw :global(svg > g > :not(line, path[fill='none'])) {
		stroke-opacity: 0;
	}
	/* a fold along the shape's own axis, a golden angle past the last one's */
	.reveal-unfold :global(svg > g > *) {
		animation-name: geometrize-shape-unfold;
		animation-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
		--fold: calc(var(--i) * 137.5deg);
	}
	.reveal-burst :global(svg > g > *) {
		animation-name: geometrize-shape-burst;
		animation-timing-function: cubic-bezier(0.16, 1, 0.3, 1);
	}
	.reveal-swirl :global(svg > g > *) {
		animation-name: geometrize-shape-swirl;
		animation-timing-function: cubic-bezier(0.16, 1, 0.3, 1);
	}
	.reveal-drop :global(svg > g > *) {
		animation-name: geometrize-shape-drop;
		animation-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
		--tilt: calc(sin(var(--i) * 2.39996rad) * 24deg);
	}

	/* Waiting: a second animation, starting once the reveal has finished. */
	.idle :global(svg:not(.handoff) > g > *) {
		--gdx: calc(cos(var(--i) * 2.39996rad) * var(--geometrize-dist));
		--gdy: calc(sin(var(--i) * 2.39996rad) * var(--geometrize-dist));
		--rest: calc(var(--geometrize-last) * var(--geometrize-gap) * 1ms + var(--geometrize-shape-ms, 400ms));
		animation-name: var(--geometrize-in), var(--geometrize-idle);
		animation-duration: var(--geometrize-shape-ms, 400ms), 3200ms;
		animation-delay: var(--at), calc(var(--rest) + 200ms + var(--d, 0) * 1500ms);
		animation-iteration-count: 1, infinite;
		animation-fill-mode: both, none;
	}
	/* held where it is, not reset: the photo may still be fading in over it */
	.idle:is(.offscreen, .loaded) :global(svg:not(.handoff) > g > *) {
		animation-play-state: running, paused;
	}

	@keyframes -global-geometrize-shape-in {
		from {
			opacity: 0;
		}
		to {
			opacity: 1;
		}
	}

	@keyframes -global-geometrize-window {
		from {
			transform: scale(0);
		}
		to {
			transform: none;
		}
	}

	@keyframes -global-geometrize-shape-pop {
		from {
			opacity: 0;
			transform: scale(0.5);
		}
		to {
			opacity: 1;
			transform: none;
		}
	}

	@keyframes -global-geometrize-shape-scatter {
		from {
			opacity: 0;
			transform: translate(var(--gdx, 0), var(--gdy, 0)) scale(0.7);
		}
		to {
			opacity: 1;
			transform: none;
		}
	}

	@keyframes -global-geometrize-shape-draw {
		from {
			stroke-dashoffset: 1;
			fill-opacity: 0;
			stroke-opacity: 1;
			animation-timing-function: cubic-bezier(0.65, 0, 0.35, 1);
		}
		60% {
			stroke-dashoffset: 0;
			fill-opacity: 0;
			stroke-opacity: 1;
			animation-timing-function: ease-out;
		}
		to {
			stroke-dashoffset: 0;
			stroke-opacity: 0;
		}
	}

	@keyframes -global-geometrize-shape-trace {
		from {
			stroke-dashoffset: 1;
		}
		to {
			stroke-dashoffset: 0;
		}
	}

	@keyframes -global-geometrize-shape-unfold {
		from {
			opacity: 0;
			transform: rotate(var(--fold)) scale(0, 1) rotate(calc(-1 * var(--fold)));
		}
		15% {
			opacity: 1;
		}
		to {
			opacity: 1;
			transform: rotate(var(--fold)) scale(1, 1) rotate(calc(-1 * var(--fold)));
		}
	}

	@keyframes -global-geometrize-shape-burst {
		from {
			opacity: 0;
			transform: translate(var(--x, 0), var(--y, 0)) scale(0.1);
		}
		20% {
			opacity: 1;
		}
		to {
			opacity: 1;
			transform: none;
		}
	}

	/* a turn about the point (--x, --y) away from the shape's own centre */
	@keyframes -global-geometrize-shape-swirl {
		from {
			opacity: 0;
			transform: translate(var(--x, 0), var(--y, 0)) rotate(-110deg) scale(0.3)
				translate(calc(-1 * var(--x, 0px)), calc(-1 * var(--y, 0px)));
		}
		30% {
			opacity: 1;
		}
		to {
			opacity: 1;
			transform: translate(var(--x, 0), var(--y, 0)) rotate(0deg) scale(1)
				translate(calc(-1 * var(--x, 0px)), calc(-1 * var(--y, 0px)));
		}
	}

	@keyframes -global-geometrize-shape-drop {
		from {
			opacity: 0;
			transform: translate(0, calc(-2.5 * var(--geometrize-dist, 0px))) rotate(var(--tilt, 0deg));
		}
		25% {
			opacity: 1;
		}
		to {
			opacity: 1;
			transform: translate(0, 0) rotate(0deg);
		}
	}

	@keyframes -global-geometrize-idle-shimmer {
		0%,
		40%,
		100% {
			opacity: 1;
			animation-timing-function: ease-in-out;
		}
		18% {
			opacity: 0.4;
			animation-timing-function: ease-in-out;
		}
	}

	@keyframes -global-geometrize-idle-drift {
		0%,
		100% {
			translate: 0 0;
			animation-timing-function: ease-in-out;
		}
		50% {
			translate: calc(var(--gdx, 0px) * 0.14) calc(var(--gdy, 0px) * 0.14);
			animation-timing-function: ease-in-out;
		}
	}

	picture {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		display: block;
	}

	/* The handoff runs the reveal backwards with the photo inside the shapes: each one
	   grows from its centre, the last fitted (small, on the detail) first and the big
	   ones sweeping over the rest; then the gaps between them fill in. The big ones
	   carry most of the picture, so they open further apart and grow for longer — on
	   an even pace the handoff rushed at its end. An alpha mask with every shape at
	   full opacity, so the shapes' colours don't matter and no window is half
	   see-through — fading big windows open read as a crossfade. */
	.handoff mask {
		mask-type: alpha;
	}
	.handoff mask :global(*) {
		fill-opacity: 1;
		stroke-opacity: 1;
	}
	.handoff :global(mask > g > *) {
		--u: calc(1 - var(--i) / var(--geometrize-last)); /* 0 opens first, 1 last */
		transform-box: fill-box;
		transform-origin: center;
		animation: geometrize-window calc((0.17 + 0.1 * var(--u)) * var(--geometrize-fade-ms, 1300ms))
			ease-out both paused;
		animation-delay: calc(var(--u) * (1 + 0.7 * var(--u)) * 0.43 * var(--geometrize-fade-ms, 1300ms));
	}
	.from .handoff :global(mask > g > *),
	.from .handoff :global(g > g > *) {
		--u: var(--d);
	}

	/* Pieces: the shapes painted with the photo, so it moves with them. */
	.geometrize .handoff:is(.flip, .assemble) :global(> g > *) {
		--u: calc(1 - var(--i) / var(--geometrize-last));
		fill-opacity: 1;
		stroke-opacity: 1;
		stroke-dasharray: none;
		animation: geometrize-window calc(0.27 * var(--geometrize-fade-ms, 1300ms)) cubic-bezier(0.22, 1, 0.36, 1)
			both paused;
		/* the big ones further apart, as in the open handoff: on an even pace the end rushed */
		--turn: calc(var(--u) * (1 + 0.7 * var(--u)));
		animation-delay: calc(var(--turn) * 0.27 * var(--geometrize-fade-ms, 1300ms));
	}
	.geometrize.from .handoff:is(.flip, .assemble) :global(> g > *) {
		--u: var(--d);
	}
	/* a shape turns edge-on, then the photo side of it turns to face you */
	.geometrize .handoff.flip :global(> g > *) {
		animation-name: geometrize-turn;
		animation-duration: calc(0.18 * var(--geometrize-fade-ms, 1300ms));
		animation-delay: calc((var(--turn) * 0.365 + 0.04) * var(--geometrize-fade-ms, 1300ms));
	}
	.turning :global(svg:not(.handoff) > g > *) {
		--u: calc(1 - var(--i) / var(--geometrize-last));
		scale: 0 1;
		transition: scale calc(0.06 * var(--geometrize-fade-ms, 1300ms)) ease-in;
		/* the last one is down before the gaps start to fill, at 0.73 */
		transition-delay: calc(
			var(--u) * (1 + 0.7 * var(--u)) * 0.365 * var(--geometrize-fade-ms, 1300ms)
		);
	}
	.turning.from :global(svg:not(.handoff) > g > *) {
		--u: var(--d);
	}
	.turning.vertical :global(svg:not(.handoff) > g > *) {
		scale: 1 0;
	}
	.vertical .handoff {
		--geometrize-edge: scale(1, 0);
	}
	.geometrize .handoff.assemble :global(> g > *) {
		--gdx: calc(cos(var(--i) * 2.39996rad) * var(--geometrize-dist));
		--gdy: calc(sin(var(--i) * 2.39996rad) * var(--geometrize-dist));
		animation-name: geometrize-assemble;
	}

	@keyframes -global-geometrize-turn {
		from {
			transform: var(--geometrize-edge, scale(0, 1));
		}
		to {
			transform: scale(1, 1);
		}
	}

	@keyframes -global-geometrize-assemble {
		from {
			opacity: 0;
			transform: translate(calc(var(--gdx) * 2), calc(var(--gdy) * 2)) rotate(calc(sin(var(--i) * 1.7rad) * 70deg))
				scale(0.4);
		}
		25% {
			opacity: 1;
		}
		to {
			opacity: 1;
			transform: translate(0, 0) rotate(0deg) scale(1);
		}
	}

	.handoff :global(.geometrize-gaps) {
		animation: geometrize-shape-in calc(var(--geometrize-fade-ms, 1300ms) * 0.27) ease-out both paused;
		animation-delay: calc(var(--geometrize-fade-ms, 1300ms) * 0.73);
	}
	.handoff.running :global(mask > g > *),
	.geometrize .handoff.running:is(.flip, .assemble) :global(> g > *),
	.handoff.running :global(.geometrize-gaps) {
		animation-play-state: running;
	}

	img {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: var(--geometrize-object-fit, cover);
		object-position: var(--geometrize-object-position, center);
		opacity: 0;
	}

	/* The handoff's copy of the photo is resampled by the svg, a touch softer or
	   sharper than the <img>'s: a short fade between the two same pictures hides
	   the tick. */
	img.loaded {
		opacity: 1;
		transition: opacity 150ms linear;
	}

	/* handoff="fade": nothing in between, the photo over the shapes */
	.crossfade img.loaded {
		transition-duration: var(--geometrize-fade-ms, 400ms);
		transition-timing-function: ease-in-out;
	}
	.crossfade.loaded :global(svg) {
		transition-delay: var(--geometrize-fade-ms, 400ms);
	}

	/* nothing will ever add .loaded without JS — show the photo as it arrives */
	@media (scripting: none) {
		img {
			opacity: 1;
		}
		/* and nothing will ever stop the idle motion under it: once is enough */
		.idle :global(svg:not(.handoff) > g > *) {
			animation-iteration-count: 1;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.geometrize.geometrize.geometrize :global(svg > g > *) {
			animation: none;
		}
		img.loaded {
			transition: none;
		}
	}
</style>
