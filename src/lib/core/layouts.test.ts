import { describe, expect, it } from 'vitest';
import { fitShapes, optionsCacheKey } from './fit.js';
import { shapeCount, shapeFragments } from './svg.js';
import type { GeometrizeLayout, GeometrizePlaceholderV2 } from './types.js';

const W = 48;
const H = 32;

/** A bright disc on a dark ramp: flat areas, a gradient and one hard edge. */
function disc(): Uint8Array {
	const data = new Uint8Array(W * H * 4);
	for (let y = 0; y < H; y++) {
		for (let x = 0; x < W; x++) {
			const inside = Math.hypot(x - 30, y - 14) < 9;
			data.set(inside ? [240, 160, 40, 255] : [20, 40 + x, 90 + y, 255], (y * W + x) * 4);
		}
	}
	return data;
}

const fit = (layout: GeometrizeLayout, shapes = 60, seed: number | false = 1) =>
	fitShapes(disc(), W, H, 960, 640, { layout, shapes, seed }) as GeometrizePlaceholderV2;

const points = (p: GeometrizePlaceholderV2) =>
	p.s.split(';').map((e) => {
		const n = e.slice(1).split(',').slice(0, -1).map(Number);
		return n.flatMap((v, i) => (i % 2 ? [] : [[v, n[i + 1]] as [number, number]]));
	});

function covers(poly: [number, number][], x: number, y: number): boolean {
	let sign = 0;
	for (let i = 0; i < poly.length; i++) {
		const [ax, ay] = poly[i];
		const [bx, by] = poly[(i + 1) % poly.length];
		const side = Math.sign((bx - ax) * (y - ay) - (by - ay) * (x - ax));
		if (side && sign && side !== sign) return false;
		sign ||= side;
	}
	return true;
}

describe('tiled layouts', () => {
	it.each(['mesh', 'cells', 'dots'] as const)('%s stays within the shape count and repeats by seed', (layout) => {
		const a = fit(layout);
		expect(a.v).toBe(2);
		expect(shapeCount(a)).toBeGreaterThan(20);
		expect(shapeCount(a)).toBeLessThanOrEqual(60);
		expect(shapeFragments(a)).toHaveLength(shapeCount(a));
		expect(a).toEqual(fit(layout));
		expect([a.w, a.h]).toEqual([960, 640]);
	});

	it('mesh leaves no hole anywhere in the picture', () => {
		const mesh = fit('mesh');
		const tiles = points(mesh);
		for (let y = 0.5; y < mesh.fh; y += 3) {
			for (let x = 0.5; x < mesh.fw; x += 3) {
				expect(tiles.some((t) => covers(t, x, y)), `${x},${y}`).toBe(true);
			}
		}
	});

	it('cells keep to the picture, over a dark lead', () => {
		const cells = fit('cells');
		for (const [x, y] of points(cells).flat()) {
			expect(x).toBeGreaterThanOrEqual(-4);
			expect(x).toBeLessThanOrEqual(cells.fw + 4);
			expect(y).toBeGreaterThanOrEqual(-4);
			expect(y).toBeLessThanOrEqual(cells.fh + 4);
		}
		expect(parseInt(cells.bg.slice(1, 3), 16)).toBeLessThan(40);
	});

	it('fits tiny and lopsided pictures too', () => {
		for (const layout of ['mesh', 'cells', 'dots'] as const) {
			for (const [w, h] of [[1, 1], [3, 40], [40, 2]]) {
				const p = fitShapes(new Uint8Array(w * h * 4).fill(255), w, h, w, h, { layout, shapes: 8 });
				expect(shapeFragments(p).join('')).not.toMatch(/NaN|undefined|Infinity/);
			}
		}
	});

	it('comes from a preset, a layout option beats it, and an unknown one is named', () => {
		const glass = fitShapes(disc(), W, H, W, H, { preset: 'stained-glass', shapes: 30 });
		expect(glass).toEqual(fitShapes(disc(), W, H, W, H, { layout: 'cells', alpha: 255, shapes: 30 }));
		const freed = fitShapes(disc(), W, H, W, H, { preset: 'mesh', layout: 'free', shapes: 4 });
		expect([freed.fw, freed.fh]).toEqual([W, H]);
		expect(() => fitShapes(disc(), W, H, W, H, { layout: 'spiral' as never })).toThrow(/Unknown layout/);
	});

	it('leaves the cache keys of free fits as they were', () => {
		expect(optionsCacheKey({ layout: 'free' })).toBe(optionsCacheKey({}));
		expect(optionsCacheKey({})).not.toContain('layout');
		expect(optionsCacheKey({ preset: 'mesh' })).not.toBe(optionsCacheKey({ preset: 'low-poly' }));
	});
});
