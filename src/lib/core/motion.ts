import { shapeFragments } from './svg.js';
import type { GeometrizePlaceholder } from './types.js';

/** Where an effect starts: a side, the middle, or a point as fractions of the picture (`[0.3, 0.7]`). */
export type GeometrizeFrom = 'center' | 'left' | 'right' | 'top' | 'bottom' | readonly [number, number];

const SIDES: Record<string, readonly [number, number]> = {
	center: [0.5, 0.5],
	left: [0, 0.5],
	right: [1, 0.5],
	top: [0.5, 0],
	bottom: [0.5, 1]
};

/** The point a `from` starts at, in viewBox units. */
export function originOf({ fw, fh }: GeometrizePlaceholder, from: GeometrizeFrom = 'center'): [number, number] {
	const [x, y] = typeof from === 'string' ? (SIDES[from] ?? SIDES.center) : from;
	return [x * fw, y * fh];
}

/**
 * The v2 entries as [kind, numbers]; none for a pre-0.7 (v1) placeholder. Those
 * are markup, and reading it would ship the converter to every page.
 */
function entries(p: GeometrizePlaceholder): [string, number[]][] {
	if (p.v === 1 || !p.s) return [];
	return p.s.split(';').map((e) => [e[0], e.slice(1).split(',').slice(0, -1).map(Number)]);
}

/** A shape's centre and half its size: [x, y, half width, half height]. */
export type ShapeBox = [number, number, number, number];

/** Each shape's box, in fit order. A shape that can't be read sits in the middle. */
export function shapeBoxes(placeholder: GeometrizePlaceholder): ShapeBox[] {
	const read = entries(placeholder);
	const { fw, fh } = placeholder;
	return shapeFragments(placeholder).map((_, i) => {
		const [kind, n] = read[i] ?? ['', []];
		switch (kind) {
			case 'r':
			case 'R':
				return [n[0] + n[2] / 2, n[1] + n[3] / 2, n[2] / 2, n[3] / 2];
			case 'e':
			case 'E':
				return [n[0], n[1], n[2], n[3]];
			case 'c':
				return [n[0], n[1], n[2], n[2]];
			case 'p':
			case 'l':
			case 'q': {
				const xs = n.filter((_, k) => k % 2 === 0);
				const ys = n.filter((_, k) => k % 2 === 1);
				const [l, r, t, b] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
				return [(l + r) / 2, (t + b) / 2, (r - l) / 2, (b - t) / 2];
			}
			default:
				return [fw / 2, fh / 2, fw / 2, fh / 2];
		}
	});
}

/**
 * How far each shape is from where an effect starts, 0 (first) to 1 (last), in the
 * order of `shapeFragments`: a delay for your own animation.
 * `whole` measures to the shape's far side: when the shapes are windows onto the
 * photo, a big one near the start would otherwise open half the picture at once.
 */
export function distancesFrom(
	placeholder: GeometrizePlaceholder,
	from: GeometrizeFrom,
	whole = false,
	boxes: ShapeBox[] = shapeBoxes(placeholder)
): number[] {
	const { fw, fh } = placeholder;
	const [ox, oy] = originOf(placeholder, from);
	const raw = boxes.map(([x, y, hx, hy]) => {
		const [ex, ey] = whole ? [hx, hy] : [0, 0];
		if (from === 'left') return x + ex;
		if (from === 'right') return fw - x + ex;
		if (from === 'top') return y + ey;
		if (from === 'bottom') return fh - y + ey;
		return Math.hypot(Math.abs(x - ox) + ex, Math.abs(y - oy) + ey);
	});
	const min = Math.min(...raw);
	const span = Math.max(...raw) - min || 1;
	return raw.map((v) => Math.round(((v - min) / span) * 1000) / 1000);
}

const round = (v: number) => Math.round(v * 100) / 100;

/**
 * The shapes as pieces of the photo: the same outlines painted with `paint` (a
 * pattern of the photo). A pattern turns with its shape's own `transform`, which
 * would tilt the photo inside it, so rotated shapes come back as plain outlines.
 * None for a v1 placeholder.
 */
export function photoPieces(placeholder: GeometrizePlaceholder, paint: string): string[] {
	const read = entries(placeholder);
	const plain = shapeFragments(placeholder);
	return read.map(([kind, n], i) => {
		if (kind !== 'R' && kind !== 'E') return plain[i].replace(/(fill|stroke)="#[^"]*"/, `$1="${paint}"`);
		const turn = (n[4] * Math.PI) / 180;
		const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
		if (kind === 'R') {
			const [x, y, w, h] = n;
			const corners = [[-w, -h], [w, -h], [w, h], [-w, h]].map(
				([a, b]) => `${round(x + w / 2 + (a * cos - b * sin) / 2)},${round(y + h / 2 + (a * sin + b * cos) / 2)}`
			);
			return `<polygon points="${corners.join(' ')}" fill="${paint}"/>`;
		}
		const [x, y, rx, ry, deg] = n;
		const a = `${round(x - rx * cos)} ${round(y - rx * sin)}`;
		const b = `${round(x + rx * cos)} ${round(y + rx * sin)}`;
		const arc = `A${rx} ${ry} ${deg} 1 0`;
		return `<path d="M${a}${arc} ${b}${arc} ${a}Z" fill="${paint}"/>`;
	});
}
