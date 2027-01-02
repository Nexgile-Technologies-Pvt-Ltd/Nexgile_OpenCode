/** What a question shows when it is answered, or when an account is missing. Whoever opens one that waits for words does not need it. */
import { withLateTexts } from '../i18n/index.ts'

export const ANSWERED = { path: 'inbox/answered', load: async () => (await withLateTexts(import('./pages/Answered.tsx'), 'content.kind', 'files', 'inbox.files', 'inbox.question', 'inbox.values')).Answered }
export const CONNECT = { path: 'inbox/connect', load: async () => (await withLateTexts(import('./pages/Connect.tsx'), 'documents', 'inbox.question')).Connect }
