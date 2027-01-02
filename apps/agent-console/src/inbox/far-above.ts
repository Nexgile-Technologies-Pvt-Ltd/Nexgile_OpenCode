import { withLateTexts } from '../i18n/index.ts'

/** Seldom needed, so it comes after the page, and the buttons come after it (`read-first.ts`). */
export const FAR_ABOVE = { path: 'inbox/far', load: async () => (await withLateTexts(import('./pages/FarAbove.tsx'), 'came', 'danger.says', 'files', 'inbox.far', 'inbox.files', 'inbox.values')).FarAbove }
export const MOVED_THEN = { path: 'inbox/moved-then', load: async () => (await withLateTexts(import('./pages/MovedThen.tsx'), 'inbox.far', 'inbox.when')).MovedThen }
