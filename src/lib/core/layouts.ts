import type { GeometrizeLayout } from './types.js';

/**
 * Layouts: instead of hill-climbing free shapes that overlap, cut the picture
 * into tiles that don't. Each returns v2 entries (polygons or circles), so any
 * reader of the format draws them.
 */

type Point = [number, number];
type Fit = { n: number; sse: number; rgb: [number, number, number] };
type Tile = { points: Point[]; fit: Fit };

export interface LayoutResult {
	entries: string[];
	/** Coordinate space of the entries: the fitted pixels, times SCALE. */
	fw: number;
	fh: number;
	/** The colour under the tiles, when it isn't the picture's average. */
	bg?: string;
}

/** Quarter-pixel coordinates: tiles meet edge to edge, so whole pixels show. */
const SCALE = 4;

const hex = (rgb: number[]) =>
	((1 << 24) | (rgb[0] << 16) | (rgb[1] << 8) | rgb[2]).toString(16).slice(1);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const luma = ([r, g, b]: number[]) => 0.299 * r + 0.587 * g + 0.114 * b;
const area = (p: Point[]) => {
	let sum = 0;
	for (let i = 0; i < p.length; i++) {
		const [x1, y1] = p[i];
		const [x2, y2] = p[(i + 1) % p.length];
		sum += x1 * y2 - x2 * y1;
	}
	return sum / 2;
};

/**
 * Mean colour and squared error of the pixels under a convex polygon. Row
 * prefix sums make it cost its height, not its area, so a fit can afford
 * thousands of them.
 */
class Picture {
	private sums: Float64Array[];
	constructor(
		private rgba: ArrayLike<number>,
		readonly w: number,
		readonly h: number
	) {
		this.sums = [0, 1, 2, 3].map(() => new Float64Array((w + 1) * h));
		for (let y = 0; y < h; y++) {
			for (let x = 0; x < w; x++) {
				const i = (y * w + x) * 4;
				const at = y * (w + 1) + x;
				let sq = 0;
				for (let c = 0; c < 3; c++) {
					const v = rgba[i + c];
					sq += v * v;
					this.sums[c][at + 1] = this.sums[c][at] + v;
				}
				this.sums[3][at + 1] = this.sums[3][at] + sq;
			}
		}
	}

	pixel(x: number, y: number): [number, number, number] {
		const i =
			(clamp(Math.floor(y), 0, this.h - 1) * this.w + clamp(Math.floor(x), 0, this.w - 1)) * 4;
		return [this.rgba[i], this.rgba[i + 1], this.rgba[i + 2]];
	}

	measure(points: Point[]): Fit {
		let top = Infinity;
		let bottom = -Infinity;
		for (const [, y] of points) {
			top = Math.min(top, y);
			bottom = Math.max(bottom, y);
		}
		const { w, h, sums } = this;
		const total = [0, 0, 0, 0];
		let n = 0;
		for (let y = Math.max(0, Math.ceil(top - 0.5)); y < h && y + 0.5 < bottom; y++) {
			let left = Infinity;
			let right = -Infinity;
			for (let i = 0; i < points.length; i++) {
				const [x1, y1] = points[i];
				const [x2, y2] = points[(i + 1) % points.length];
				if (y1 > y + 0.5 === y2 > y + 0.5) continue;
				const x = x1 + ((y + 0.5 - y1) / (y2 - y1)) * (x2 - x1);
				left = Math.min(left, x);
				right = Math.max(right, x);
			}
			const from = clamp(Math.ceil(left - 0.5), 0, w);
			const to = clamp(Math.ceil(right - 0.5), 0, w);
			if (to <= from) continue;
			const row = y * (w + 1);
			for (let c = 0; c < 4; c++) total[c] += sums[c][row + to] - sums[c][row + from];
			n += to - from;
		}
		if (!n) {
			const mid = points.reduce(([x, y], p) => [x + p[0], y + p[1]], [0, 0]);
			return { n, sse: 0, rgb: this.pixel(mid[0] / points.length, mid[1] / points.length) };
		}
		const rgb = total.slice(0, 3).map((v) => v / n) as [number, number, number];
		return {
			n,
			sse: Math.max(0, total[3] - n * (rgb[0] ** 2 + rgb[1] ** 2 + rgb[2] ** 2)),
			rgb: rgb.map(Math.round) as [number, number, number]
		};
	}
}

/**
 * Tiles in the order they matter: how much of the bare background each one
 * corrects. That is what fit order means for free shapes, so a reveal still
 * starts with the picture's big regions.
 */
function byWeight(tiles: Tile[], bg: number[]): Tile[] {
	const weight = ({ fit }: Tile) =>
		Math.max(fit.n, 1) *
		(12 + Math.hypot(fit.rgb[0] - bg[0], fit.rgb[1] - bg[1], fit.rgb[2] - bg[2]));
	return tiles.map((t) => [weight(t), t] as const).sort((a, b) => b[0] - a[0]).map(([, t]) => t);
}

/** Moves every edge of a convex, clockwise-in-screen polygon outwards by `by`. */
function grow(points: Point[], by: number): Point[] {
	const [cx, cy] = [0, 1].map((k) => points.reduce((s, p) => s + p[k], 0) / points.length);
	return points.map(([x, y]) => {
		const d = Math.hypot(x - cx, y - cy) || 1;
		return [x + ((x - cx) / d) * by, y + ((y - cy) / d) * by];
	});
}

const polygon = (points: Point[], rgb: number[], fw: number, fh: number) =>
	`p${points
		.map(([x, y]) => `${clamp(Math.round(x * SCALE), 0, fw)},${clamp(Math.round(y * SCALE), 0, fh)}`)
		.join(',')},${hex(rgb)}`;

// ── mesh ───────────────────────────────────────────────────────────────────

/**
 * A low-poly mesh: triangles that share their edges and cover the picture. Grown
 * by splitting the worst triangle where it helps most, then every vertex climbs
 * towards the picture's own edges, and shared edges flip when that fits better.
 */
function* mesh(
	px: Picture,
	count: number,
	effort: number,
	next: () => number
): Generator<void, Tile[]> {
	const { w, h } = px;
	const points: Point[] = [[0, 0], [w, 0], [w, h], [0, h]];
	let tris: [number, number, number][] = [[0, 1, 2], [0, 2, 3]];
	const whole = px.measure(points);
	// Slivers fit an edge well and look like scratches: charge for the squared
	// longest side over the area, in units of the picture's own error.
	const thin = (whole.sse / Math.max(1, count)) * 0.035;
	const at = (t: number[]) => t.map((i) => points[i]);
	const cost = (p: Point[]) => {
		const size = area(p);
		if (size < 0.75) return Infinity;
		let longest = 0;
		for (let i = 0; i < 3; i++) {
			const a = p[i];
			const b = p[(i + 1) % 3];
			longest = Math.max(longest, (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2);
		}
		return px.measure(p).sse + thin * (longest / (2 * size));
	};

	const flip = () => {
		const edges = new Map<number, number>();
		for (let t = 0; t < tris.length; t++) {
			for (let e = 0; e < 3; e++) {
				const a = tris[t][e];
				const b = tris[t][(e + 1) % 3];
				const other = edges.get(b * 4096 + a);
				if (other === undefined) {
					edges.set(a * 4096 + b, t);
					continue;
				}
				const c = tris[t][(e + 2) % 3];
				const d = tris[other].find((i) => i !== a && i !== b);
				// an earlier flip in this pass can have moved the edge out of either one
				if (d === undefined || !tris[other].includes(a) || !tris[other].includes(b)) continue;
				const now = cost(at(tris[t])) + cost(at(tris[other]));
				const then = cost(at([c, a, d])) + cost(at([d, b, c]));
				if (then < now) {
					tris[t] = [c, a, d];
					tris[other] = [d, b, c];
					break;
				}
			}
		}
	};

	const inset = Math.max(w, h) * 0.04; // this near the frame, a new point sits on it
	while (tris.length < count) {
		let worst = 0;
		let most = -1;
		for (let t = 0; t < tris.length; t++) {
			const p = at(tris[t]);
			const { sse } = px.measure(p);
			if (sse > most && area(p) > 6) [most, worst] = [sse, t];
		}
		if (most <= 0) break; // flat, or down to the pixels: nothing left to split
		const t = tris[worst];
		const [a, b, c] = at(t);
		let best = Infinity;
		let pick: { point: Point; made: [number, number, number][]; cut: number } | undefined;
		const fresh = points.length;
		for (let i = 0; i < 24; i++) {
			let u = next();
			let v = next();
			if (u + v > 1) [u, v] = [1 - u, 1 - v];
			let point: Point = [a[0] + (b[0] - a[0]) * u + (c[0] - a[0]) * v, a[1] + (b[1] - a[1]) * u + (c[1] - a[1]) * v];
			// On the frame it splits its one triangle in two; inside, in three.
			let edge = -1;
			for (let e = 0; e < 3; e++) {
				const p = points[t[e]];
				const q = points[t[(e + 1) % 3]];
				for (const [k, side] of [[0, 0], [0, w], [1, 0], [1, h]]) {
					if (p[k] === side && q[k] === side && Math.abs(point[k] - side) < inset) {
						point = k ? [point[0], side] : [side, point[1]];
						edge = e;
					}
				}
			}
			if (edge < 0 && count - tris.length < 2) {
				edge = [0, 1, 2].find((e) => [0, 1].some((k) => {
					const p = points[t[e]];
					const q = points[t[(e + 1) % 3]];
					return p[k] === q[k] && (p[k] === 0 || p[k] === (k ? h : w));
				})) ?? -1;
				if (edge < 0) continue;
				const p = points[t[edge]];
				const q = points[t[(edge + 1) % 3]];
				const m = 0.3 + 0.4 * next();
				point = [p[0] + (q[0] - p[0]) * m, p[1] + (q[1] - p[1]) * m];
			}
			const made = [0, 1, 2]
				.filter((e) => e !== edge)
				.map((e) => [t[e], t[(e + 1) % 3], fresh] as [number, number, number]);
			points[fresh] = point;
			const score = made.reduce((s, m) => s + cost(at(m)), 0);
			if (score < best) {
				best = score;
				pick = { point, made, cut: edge };
			}
		}
		points.length = fresh;
		if (!pick) break;
		points.push(pick.point);
		tris.splice(worst, 1, ...pick.made);
		flip();
		yield;
	}

	const rounds = 6;
	const tries = Math.max(1, Math.round(effort / rounds));
	for (let round = 0; round < rounds; round++) {
		const reach = (Math.max(w, h) / 10) * (1 - round / rounds) + 0.5;
		for (let i = 4; i < points.length; i++) {
			const star = tris.filter((t) => t.includes(i));
			let now = star.reduce((s, t) => s + cost(at(t)), 0);
			for (let n = 0; n < tries; n++) {
				const old = points[i];
				const move = [0, 1].map((k) => {
					const side = k ? h : w;
					if (old[k] === 0 || old[k] === side) return old[k]; // slides along the frame
					return clamp(old[k] + (next() + next() - 1) * reach, 0.5, side - 0.5);
				}) as Point;
				points[i] = move;
				const then = star.reduce((s, t) => s + cost(at(t)), 0);
				if (then < now) now = then;
				else points[i] = old;
			}
		}
		flip();
		yield;
	}
	return tris.map((t) => ({ points: at(t), fit: px.measure(at(t)) }));
}

// ── cells ──────────────────────────────────────────────────────────────────

/** The part of the picture nearer to `sites[i]` than to any other, less `gap` all round. */
function cell(sites: Point[], i: number, w: number, h: number, gap: number): Point[] {
	const [sx, sy] = sites[i];
	let shape: Point[] = [[0, 0], [w, 0], [w, h], [0, h]];
	for (let j = 0; j < sites.length && shape.length; j++) {
		if (j === i) continue;
		const dx = sites[j][0] - sx;
		const dy = sites[j][1] - sy;
		const d = Math.hypot(dx, dy);
		if (!d) continue;
		// signed distance past the bisector, moved `gap` towards the site
		const past = ([x, y]: Point) => ((x - sx) * dx + (y - sy) * dy) / d - d / 2 + gap;
		const cut: Point[] = [];
		for (let k = 0; k < shape.length; k++) {
			const p = shape[k];
			const q = shape[(k + 1) % shape.length];
			const a = past(p);
			const b = past(q);
			if (a <= 0) cut.push(p);
			if (a < 0 !== b < 0 && a !== b) {
				const m = a / (a - b);
				cut.push([p[0] + (q[0] - p[0]) * m, p[1] + (q[1] - p[1]) * m]);
			}
		}
		shape = cut;
	}
	return shape;
}

/**
 * Voronoi cells, small where the picture is busy and large where it is calm, each
 * a pane with the dark background showing between them like lead.
 */
function* cells(px: Picture, count: number, next: () => number): Generator<void, Tile[]> {
	const { w, h } = px;
	// how busy each pixel's neighbourhood is, over a floor that keeps calm areas tiled
	const busy = new Float64Array(w * h);
	let sum = 0;
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			let g = 0;
			for (let c = 0; c < 3; c++) {
				g += Math.abs(px.pixel(x + 1, y)[c] - px.pixel(x - 1, y)[c]);
				g += Math.abs(px.pixel(x, y + 1)[c] - px.pixel(x, y - 1)[c]);
			}
			busy[y * w + x] = g;
			sum += g;
		}
	}
	const floor = sum / (w * h) / 2 + 1;
	let peak = 0;
	for (let i = 0; i < busy.length; i++) {
		busy[i] = Math.min(busy[i], floor * 10) + floor;
		peak = Math.max(peak, busy[i]);
	}

	const sites: Point[] = [];
	while (sites.length < Math.min(count, w * h)) {
		const x = next() * w;
		const y = next() * h;
		if (next() * peak <= busy[Math.floor(y) * w + Math.floor(x)]) sites.push([x, y]);
	}
	for (let round = 0; round < 24; round++) {
		const acc = sites.map(() => [0, 0, 0]);
		for (let y = 0; y < h; y++) {
			for (let x = 0; x < w; x++) {
				let near = 0;
				let best = Infinity;
				for (let i = 0; i < sites.length; i++) {
					const d = (sites[i][0] - x - 0.5) ** 2 + (sites[i][1] - y - 0.5) ** 2;
					if (d < best) [best, near] = [d, i];
				}
				const m = busy[y * w + x];
				acc[near][0] += m * (x + 0.5);
				acc[near][1] += m * (y + 0.5);
				acc[near][2] += m;
			}
		}
		acc.forEach(([x, y, m], i) => m && (sites[i] = [x / m, y / m]));
		yield;
	}
	const gap = Math.max(w, h) * 0.0035;
	return sites
		.map((_, i) => ({ points: cell(sites, i, w, h, gap), fit: px.measure(cell(sites, i, w, h, 0)) }))
		.filter((t) => t.points.length > 2);
}

// ── dots ───────────────────────────────────────────────────────────────────

/** Halftone: a staggered screen of dots, each as big as its spot differs from the paper. */
function dots(px: Picture, count: number, paper: number[]) {
	const { w, h } = px;
	let step = Math.sqrt((w * h) / count / 0.866);
	let grid: Point[] = [];
	// the count that fits is only known once the rows are laid: widen until it does
	for (; ; step *= 1.01) {
		const row = step * 0.866;
		const rows = Math.max(1, Math.round(h / row));
		const cols = Math.max(1, Math.round(w / step));
		grid = [];
		for (let r = 0; r < rows; r++) {
			for (let c = r % 2 ? 0 : 0.5; c <= cols - (r % 2 ? 0 : 0.5); c++) {
				grid.push([(c / cols) * w, ((r + 0.5) / rows) * h]);
			}
		}
		if (grid.length <= count) break;
	}
	const spots = grid.map(([x, y]) => {
		const s = step / 2;
		const { rgb } = px.measure([[x - s, y - s], [x + s, y - s], [x + s, y + s], [x - s, y + s]]);
		return { x, y, rgb, tone: Math.abs(luma(rgb) - luma(paper)) };
	});
	const most = Math.max(1, ...spots.map((s) => s.tone));
	return spots
		.map((s) => ({ ...s, r: step * (0.16 + 0.44 * Math.sqrt(s.tone / most)) }))
		.sort((a, b) => b.r - a.r);
}

// ── entry point ────────────────────────────────────────────────────────────

/** Runs a layout, one step per `next()`. `rgba` must be opaque; `bg` is its average. */
export function* layoutSteps(
	layout: Exclude<GeometrizeLayout, 'free'>,
	rgba: ArrayLike<number>,
	w: number,
	h: number,
	bg: [number, number, number],
	{ shapes, effort, random }: { shapes: number; effort: number; random: () => number }
): Generator<void, LayoutResult> {
	const px = new Picture(rgba, w, h);
	const fw = w * SCALE;
	const fh = h * SCALE;
	if (shapes < 1) return { entries: [], fw, fh };

	if (layout === 'mesh') {
		const tiles = yield* mesh(px, shapes, effort, random);
		// Neighbours painted edge to edge leave an anti-aliased hairline between
		// them, so each tile reaches a little under the next.
		return {
			entries: byWeight(tiles, bg).map((t) => polygon(grow(t.points, 0.45), t.fit.rgb, fw, fh)),
			fw,
			fh
		};
	}
	if (layout === 'cells') {
		const lead = bg.map((v) => Math.round(v * 0.28));
		const tiles = yield* cells(px, shapes, random);
		return {
			entries: byWeight(tiles, lead).map((t) => polygon(t.points, t.fit.rgb, fw, fh)),
			fw,
			fh,
			bg: `#${hex(lead)}`
		};
	}
	// dots: dark paper for a dark picture, light for a light one, tinted by it
	const dark = luma(bg) < 128;
	const paper = bg.map((v) => Math.round(dark ? v * 0.35 : 255 - (255 - v) * 0.3));
	return {
		entries: dots(px, shapes, paper).map(
			(d) => `c${Math.round(d.x * SCALE)},${Math.round(d.y * SCALE)},${Math.max(1, Math.round(d.r * SCALE))},${hex(d.rgb)}`
		),
		fw,
		fh,
		bg: `#${hex(paper)}`
	};
}
