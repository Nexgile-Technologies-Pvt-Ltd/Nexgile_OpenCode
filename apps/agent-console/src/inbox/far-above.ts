import { withLateTexts } from '../i18n/index.ts'

/** The day that a letter sets, above a question. */
export const WANTED_BY = { path: 'inbox/wanted', load: async () => (await withLateTexts(import('./pages/WantedBy.tsx'), 'files', 'inbox.far', 'inbox.files')).WantedBy }
/** Seldom needed, so it comes after the page, and the buttons come after it (`read-first.ts`). */
export const FAR_ABOVE = { path: 'inbox/far', load: async () => (await withLateTexts(import('./pages/FarAbove.tsx'), 'came', 'danger.says', 'files', 'inbox.elsewhere', 'inbox.far', 'inbox.files', 'inbox.values', 'otherwise.how')).FarAbove }
/** It comes with the notice above, so it stands there as soon as the other buttons. */
export const TO_ME = { path: 'inbox/to-me', load: async () => (await withLateTexts(import('./pages/RealNow.tsx'), 'inbox.far')).ToMe }
export const MOVED_THEN = { path: 'inbox/moved-then', load: async () => (await withLateTexts(import('./pages/MovedThen.tsx'), 'inbox.far', 'inbox.when')).MovedThen }
