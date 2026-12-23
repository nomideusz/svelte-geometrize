import { describe, expect, it } from 'vitest';
import { distancesFrom, originOf, photoPieces, shapeBoxes } from './motion.js';
import type { GeometrizePlaceholderV1, GeometrizePlaceholderV2 } from './types.js';

// one of each kind, left to right
const every: GeometrizePlaceholderV2 = {
	v: 2, w: 1000, h: 500, fw: 100, fh: 50, bg: '#102030', a: 0.5,
	s: 'p0,0,10,0,0,10,ff0000;r10,10,10,20,00ff00;R20,10,20,10,90,0000ff;e50,20,5,8,ffff00;E60,20,10,4,30,00ffff;c80,25,4,ff00ff;l85,0,95,50,ffffff'
};
const unread: GeometrizePlaceholderV1 = {
	v: 1, w: 10, h: 10, fw: 10, fh: 10, bg: '#000000', s: ['<text>?</text>']
};

describe('shapeBoxes', () => {
	it('finds the middle and half size of every kind', () => {
		expect(shapeBoxes(every)).toEqual([
			[5, 5, 5, 5],
			[15, 20, 5, 10],
			[30, 15, 10, 5],
			[50, 20, 5, 8],
			[60, 20, 10, 4],
			[80, 25, 4, 4],
			[90, 25, 5, 25]
		]);
	});

	it('puts a shape it cannot read in the middle', () => {
		expect(shapeBoxes(unread)).toEqual([[5, 5, 5, 5]]);
	});
});

describe('distancesFrom', () => {
	it('runs from 0 to 1 away from the start', () => {
		const left = distancesFrom(every, 'left');
		expect(left[0]).toBe(0);
		expect(left.at(-1)).toBe(1);
		expect([...left].sort((a, b) => a - b)).toEqual(left);
		expect(distancesFrom(every, 'right')).toEqual([...left].map((v) => +(1 - v).toFixed(3)));
	});

	it('takes a point as fractions', () => {
		expect(originOf(every, [0.8, 0.5])).toEqual([80, 25]);
		expect(distancesFrom(every, [0.8, 0.5])[5]).toBe(0);
	});

	it('is 0 throughout when every shape is as far', () => {
		expect(distancesFrom(unread, 'center')).toEqual([0]);
	});
});

describe('photoPieces', () => {
	it('paints every shape, none of them turned', () => {
		const pieces = photoPieces(every, 'url(#x)');
		expect(pieces).toHaveLength(7);
		for (const piece of pieces) {
			expect(piece).toMatch(/(fill|stroke)="url\(#x\)"/);
			expect(piece).not.toMatch(/transform|#[0-9a-f]{6}|NaN/);
		}
		// 20×10 about (30, 15), a quarter turn: 10×20
		expect(pieces[2]).toBe('<polygon points="35,5 35,25 25,25 25,5" fill="url(#x)"/>');
	});

	it('has nothing for markup it cannot read', () => {
		expect(photoPieces(unread, 'url(#x)')).toEqual([]);
	});
});
