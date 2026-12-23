import { describe, expect, it } from 'vitest';
import { effectsFor } from './effects.js';
import { takeShapes } from './svg.js';
import type { GeometrizePlaceholderV1, GeometrizePlaceholderV2 } from './types.js';

const picture = (s: string[], a = 0.5): GeometrizePlaceholderV2 => ({
	v: 2, w: 1200, h: 800, fw: 120, fh: 80, bg: '#909090', a, s: s.join(';')
});
const dot = (x: number, y: number, colour: string, size = 6) => `r${x - size / 2},${y - size / 2},${size},${size},${colour}`;
// a wall and a floor behind it all: big, so they say nothing about the subject
const room = ['r0,0,120,60,a0a0a0', 'r0,50,120,30,808080'];
const spots = (at: [number, number][], colour = 'c02010') => at.map(([x, y]) => dot(x, y, colour));

const subject = picture([...room, ...spots([[88, 26], [92, 30], [90, 36], [94, 24], [86, 32], [90, 30]])]);
const row = picture([...room, ...spots([[6, 40], [22, 42], [38, 39], [54, 41], [70, 40], [86, 42], [102, 39], [116, 41]])]);
const crowd = picture([...room, ...spots([[14, 12], [16, 66], [40, 38], [60, 14], [62, 64], [84, 40], [104, 12], [106, 68]])]);

describe('effectsFor', () => {
	it('starts at the subject, not at the biggest shapes', () => {
		const { from, reveal, handoff } = effectsFor(subject);
		expect([reveal, handoff]).toEqual(['burst', 'flip']);
		const [x, y] = from as [number, number];
		expect(Math.abs(x - 0.75)).toBeLessThan(0.03);
		expect(Math.abs(y - 0.37)).toBeLessThan(0.05);
	});

	it('runs along a row, whichever way it lies', () => {
		expect(effectsFor(row)).toEqual({ reveal: 'unfold', handoff: 'flip', from: 'left' });
		const onEnd = (e: string) => e.replace(/^r([\d.-]+),([\d.-]+),([\d.]+),([\d.]+)/, 'r$2,$1,$4,$3');
		const upright = { ...row, w: 800, h: 1200, fw: 80, fh: 120, s: row.s.split(';').map(onEnd).join(';') };
		expect(effectsFor(upright)).toEqual({ reveal: 'unfold', handoff: 'flip', from: 'top' });
	});

	it('drops a busy scene into place', () => {
		expect(effectsFor(crowd)).toMatchObject({ reveal: 'drop', handoff: 'flip' });
	});

	it('leaves a quiet picture quiet', () => {
		const quiet = { ...crowd, s: crowd.s.replaceAll('c02010', '989490') };
		expect(effectsFor(quiet)).toMatchObject({ reveal: 'fade', handoff: 'open' });
	});

	it('draws lines', () => {
		const lines = picture(['l10,10,60,30,c02010', 'l20,60,100,20,2010c0', 'q10,70,50,0,110,70,10c020']);
		expect(effectsFor(lines)).toMatchObject({ reveal: 'draw', handoff: 'open' });
	});

	it('picks nothing where there is nothing to read', () => {
		const old: GeometrizePlaceholderV1 = { v: 1, w: 10, h: 10, fw: 10, fh: 10, bg: '#000000', s: ['<text>?</text>'] };
		expect(effectsFor(old)).toEqual({});
		expect(effectsFor(picture([]))).toEqual({});
		expect(effectsFor(picture(['r0,0,120,80,336699']))).toEqual({});
		expect(effectsFor(picture(spots([[14, 12], [60, 40], [90, 70]])))).toEqual({});
		expect(effectsFor(picture(['nonsense', 'x1,2,zzzzzz']))).toEqual({});
	});

	it('keeps to the same subject when the shapes are trimmed', () => {
		const [a, b] = [effectsFor(subject), effectsFor(takeShapes(subject, 6))].map((e) => e.from as [number, number]);
		expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(0.05);
	});

	it('stays inside the picture when shapes hang over its edge', () => {
		const { from } = effectsFor(picture([...room, ...spots([[-20, 90], [-14, 84], [-18, 88], [-10, 86]])]));
		for (const v of from as [number, number]) expect(v >= 0 && v <= 1).toBe(true);
	});
});
