/**
 * Tailwind's default theme and reset, imported as text by `app-tailwind.ts` (ART-71) with
 * `with { type: 'text' }`: Bun reads them from source, and `scripts/build/app-build-worker.ts` loads them
 * for esbuild.
 */
declare module 'tailwindcss/theme.css' {
  const text: string
  export default text
}

declare module 'tailwindcss/preflight.css' {
  const text: string
  export default text
}
