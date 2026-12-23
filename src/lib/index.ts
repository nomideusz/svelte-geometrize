export type { GeometrizePlaceholder, GeometrizePlaceholderV1, GeometrizePlaceholderV2, GeometrizeHandoff, GeometrizeIdle, GeometrizeLayout, GeometrizeOptions, GeometrizePreset, GeometrizeReveal, ShapeKind } from './core/types.js';
export { PRESETS } from './core/presets.js';
export { placeholderToSvg, placeholderToDataUri, shapeCount, takeShapes, shapeFragments, shapeGroupOpen, compactPlaceholder } from './core/svg.js';
export {
	default as GeometrizedImage,
	type GeometrizeSource,
	type GeometrizeObjectFit
} from './components/GeometrizedImage.svelte';
export { effectsFor, type GeometrizeEffects } from './core/effects.js';
export { distancesFrom, type GeometrizeFrom } from './core/motion.js';
