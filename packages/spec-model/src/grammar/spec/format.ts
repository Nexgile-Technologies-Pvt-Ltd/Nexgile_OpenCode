/**
 * Text shared by the batch's own formatter and the spec module. Imports
 * nothing, so `batch.ts` can use it without an import cycle.
 */

/** "Wave 1: 1.1, 1.2 · Wave 2: 2.1". */
export function formatSpecWaves(waves: readonly (readonly string[])[]): string {
	return waves.map((wave, index) => `Wave ${index + 1}: ${wave.join(", ")}`).join(" · ")
}
