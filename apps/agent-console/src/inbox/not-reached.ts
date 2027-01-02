import { withLateTexts } from '../i18n/index.ts'

/** Seldom needed, so it comes after the page. */
export const NOT_REACHED = { path: 'inbox/notReached', load: async () => (await withLateTexts(import('./pages/NotReached.tsx'), 'inbox.notReached')).NotReached }
