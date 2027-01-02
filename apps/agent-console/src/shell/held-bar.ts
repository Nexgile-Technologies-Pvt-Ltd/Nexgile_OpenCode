/** Loaded with the first page on which somebody can decide, so that it is there at once when they have (`state/held.ts`). */
import { withLateTexts } from '../i18n/index.ts'

export const HELD_BAR = { path: 'shell/held', load: async () => (await withLateTexts(import('./HeldBar.tsx'), 'held')).HeldBar }
