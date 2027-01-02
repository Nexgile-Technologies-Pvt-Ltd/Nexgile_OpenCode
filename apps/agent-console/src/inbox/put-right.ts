import { withLateTexts } from '../i18n/index.ts'

/** The form for a no that puts several things right: it opens with a press, so a start does not load it. */
export const PUT_RIGHT = { path: 'inbox/right', load: async () => (await withLateTexts(import('./pages/PutRight.tsx'), 'inbox.decide', 'inbox.right')).PutRight }
