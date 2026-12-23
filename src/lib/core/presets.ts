import type { GeometrizeLayout, GeometrizePreset, ShapeKind } from './types.js';

/** Named looks for the `preset` option: shape kinds and their opacity, or a tiled layout. */
export const PRESETS: Record<
	GeometrizePreset,
	{ shapeTypes: ShapeKind[]; alpha: number; layout?: GeometrizeLayout }
> = {
	triangles: { shapeTypes: ['triangle'], alpha: 128 },
	'low-poly': { shapeTypes: ['triangle'], alpha: 255 },
	soft: { shapeTypes: ['rotated-ellipse'], alpha: 96 },
	mosaic: { shapeTypes: ['rectangle'], alpha: 255 },
	bubbles: { shapeTypes: ['circle'], alpha: 200 },
	collage: { shapeTypes: ['rotated-rectangle'], alpha: 230 },
	threads: { shapeTypes: ['quadratic-bezier'], alpha: 255 },
	mesh: { shapeTypes: ['triangle'], alpha: 255, layout: 'mesh' },
	'stained-glass': { shapeTypes: ['triangle'], alpha: 255, layout: 'cells' },
	halftone: { shapeTypes: ['circle'], alpha: 255, layout: 'dots' }
};
