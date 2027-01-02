import { withLateTexts } from '../i18n/index.ts'

/** The people outside who were asked: most tasks have none, so the code comes with the first that has some. */
export const ASKED_OUTSIDE = { path: 'inbox/outside', load: async () => (await withLateTexts(import('./pages/AskedOutside.tsx'), 'content.kind', 'files', 'inbox.files', 'inbox.limit', 'inbox.lost', 'inbox.outside', 'inbox.problem', 'inbox.values', 'outside.why')).AskedOutside }
