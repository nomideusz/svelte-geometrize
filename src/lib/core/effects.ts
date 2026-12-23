import { shapeBoxes, type GeometrizeFrom } from './motion.js';
import type { GeometrizeHandoff, GeometrizePlaceholder, GeometrizeReveal } from './types.js';

/** What `effectsFor` picks: spread it on `<GeometrizedImage>`. */
export interface GeometrizeEffects {
	reveal: GeometrizeReveal;
	handoff: GeometrizeHandoff;
	from: GeometrizeFrom;
}

type RGB = [number, number, number];
const rgb = (hex: string) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as RGB;
/** How different two colours look, 0–1: green counts most, blue least. */
const contrast = (a: RGB, b: RGB) =>
	Math.hypot((a[0] - b[0]) * 0.55, (a[1] - b[1]) * 0.77, (a[2] - b[2]) * 0.33) / 255;

// Set on 42 pictures: photos of people, rooms, groups and landscapes, and drawings.
/** Average pull of a shape under which a picture is quiet. */
const QUIET = 0.11;
/** Share of the interest within a fifth of the diagonal that makes one subject. */
const SUBJECT = 0.55;
/** Length over width that makes a row. */
const ROW = 2.1;

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

/**
 * The effects that suit one picture, read off its shapes — no photo, no refit, so
 * it works on placeholders stored long ago, on the server or in the browser.
 *
 * The fit spends its small, strong shapes on what stands out, so they show where
 * the subject is, and every effect starts there. The rest goes by what it looks like:
 *
 *   one subject        burst out of it, then flip
 *   a row, a horizon   unfold along it from the near side, then flip
 *   a busy scene       drop into place, then flip
 *   a quiet picture    fade, then open
 *   drawn in lines     draw, then open
 *
 * Empty, so the defaults, for a placeholder with nothing to read: format 1, or one
 * flat colour.
 */
export function effectsFor(placeholder: GeometrizePlaceholder): Partial<GeometrizeEffects> {
	if (placeholder.v === 1 || !placeholder.s) return {};
	const { fw, fh } = placeholder;
	const shapes = placeholder.s.split(';');
	const boxes = shapeBoxes(placeholder);
	const colours = shapes.map((s) => rgb(s.slice(-6)));
	const areas = boxes.map(([, , hx, hy]) => hx * hy + 1);
	// not `bg`: under tiles that is the gap between them, not the picture's average
	const mean = [0, 1, 2].map((c) => sum(colours.map((k, i) => k[c] * areas[i])) / sum(areas)) as RGB;

	const weights = boxes.map(
		([, , hx, hy], i) => contrast(colours[i], mean) * Math.max(0, 1 - 2 * Math.sqrt((hx * hy) / (fw * fh))) ** 2
	);
	const total = sum(weights);
	if (!(total > 0.001 * shapes.length)) return {}; // one flat colour, or entries that don't read
	const centres = boxes.map(([x, y]) => [Math.min(Math.max(x, 0), fw), Math.min(Math.max(y, 0), fh)]);
	const diagonal = Math.hypot(fw, fh);

	// The subject: the shape with the most going on around it (ties lean to the
	// middle), then the balance point of that neighbourhood.
	const around = (x: number, y: number) =>
		centres.map(([a, b], i) => weights[i] * Math.exp(-((a - x) ** 2 + (b - y) ** 2) / (0.05 * diagonal ** 2)));
	let best = 0;
	let at = [fw / 2, fh / 2];
	for (const [x, y] of centres) {
		const score = sum(around(x, y)) * (1 - 0.35 * Math.hypot(x / fw - 0.5, y / fh - 0.5));
		if (score > best) [best, at] = [score, [x, y]];
	}
	for (let i = 0; i < 3; i++) {
		const near = around(at[0], at[1]);
		at = [0, 1].map((axis) => sum(near.map((w, k) => w * centres[k][axis])) / sum(near));
	}
	const from = at.map((v, axis) => Math.round((v / [fw, fh][axis]) * 100) / 100) as [number, number];

	if (shapes.filter((s) => s[0] === 'l' || s[0] === 'q').length > shapes.length / 2)
		return { reveal: 'draw', handoff: 'open', from };
	if (total / shapes.length < QUIET) return { reveal: 'fade', handoff: 'open', from };

	const held = sum(weights.filter((_, i) => Math.hypot(centres[i][0] - at[0], centres[i][1] - at[1]) < 0.2 * diagonal));
	if (held / total > SUBJECT) return { reveal: 'burst', handoff: 'flip', from };

	// how stretched the interesting part is, and which way: the axes of its covariance
	const [mx, my] = [0, 1].map((axis) => sum(weights.map((w, i) => w * centres[i][axis])) / total);
	const moment = (f: (dx: number, dy: number) => number) =>
		sum(weights.map((w, i) => w * f(centres[i][0] - mx, centres[i][1] - my))) / total;
	const [xx, yy, xy] = [moment((x) => x * x), moment((_, y) => y * y), moment((x, y) => x * y)];
	const half = (xx + yy) / 2;
	const q = Math.hypot((xx - yy) / 2, xy);
	if (half + q > ROW ** 2 * (half - q)) {
		const side = xx > yy ? (from[0] < 0.5 ? 'left' : 'right') : from[1] < 0.5 ? 'top' : 'bottom';
		return { reveal: 'unfold', handoff: 'flip', from: side };
	}
	return { reveal: 'drop', handoff: 'flip', from };
}
