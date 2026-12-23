/// <reference types="node" preserve="true" />
import sharp from 'sharp';
import { fitSteps, DEFAULT_OPTIONS } from '../core/fit.js';
import type { GeometrizeOptions, GeometrizePlaceholder } from '../core/types.js';

export { fitShapes, DEFAULT_OPTIONS, optionsCacheKey } from '../core/fit.js';
export { PRESETS } from '../core/presets.js';
export { placeholderToSvg, placeholderToDataUri, shapeCount, takeShapes, shapeFragments, shapeGroupOpen, compactPlaceholder } from '../core/svg.js';
export { effectsFor, type GeometrizeEffects } from '../core/effects.js';
export { distancesFrom, type GeometrizeFrom } from '../core/motion.js';
export type { GeometrizeHandoff, GeometrizeLayout, GeometrizeOptions, GeometrizePlaceholder, GeometrizePlaceholderV1, GeometrizePlaceholderV2, GeometrizePreset, GeometrizeReveal, ShapeKind } from '../core/types.js';

/**
 * Generates a placeholder from an image file or buffer. Decodes with sharp,
 * downscales to `maxSize` (fitting cost scales with pixel count; the SVG
 * scales back up losslessly), then fits shapes — yielding to the event loop
 * between steps, so a server fitting an upload keeps answering meanwhile.
 *
 * Requires the optional peer dependency `sharp`.
 */
export async function generatePlaceholder(
	input: string | Buffer,
	options: GeometrizeOptions = {}
): Promise<GeometrizePlaceholder> {
	const maxSize = options.maxSize ?? DEFAULT_OPTIONS.maxSize;
	const image = sharp(input).rotate(); // apply EXIF orientation
	const meta = await image.metadata();
	if (!meta.width || !meta.height) {
		throw new Error('svelte-geometrize: could not read image dimensions');
	}
	// metadata() reports pre-rotation dimensions; swap for sideways EXIF orientations
	const sideways = meta.orientation !== undefined && meta.orientation >= 5;
	const sourceWidth = sideways ? meta.height : meta.width;
	const sourceHeight = sideways ? meta.width : meta.height;

	const { data, info } = await image
		.resize(maxSize, maxSize, { fit: 'inside', withoutEnlargement: true })
		.ensureAlpha()
		.raw()
		.toBuffer({ resolveWithObject: true });

	const steps = fitSteps(
		new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
		info.width,
		info.height,
		sourceWidth,
		sourceHeight,
		options
	);
	let step = steps.next();
	while (!step.done) {
		await new Promise((resolve) => setImmediate(resolve));
		step = steps.next();
	}
	return step.value;
}

/**
 * Fetch a remote image and generate a placeholder. Convenience for CMS / ingest scripts.
 */
export async function generatePlaceholderFromUrl(
	url: string,
	options: GeometrizeOptions = {},
	init?: RequestInit
): Promise<GeometrizePlaceholder> {
	const res = await fetch(url, init);
	if (!res.ok) {
		throw new Error(`svelte-geometrize: failed to fetch ${url} (${res.status})`);
	}
	const bytes = Buffer.from(await res.arrayBuffer());
	return generatePlaceholder(bytes, options);
}
