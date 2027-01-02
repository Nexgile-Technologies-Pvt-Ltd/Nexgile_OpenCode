/** What is in the files of a request, below the reason why a person is asked. */
import { withLateTexts } from '../i18n/index.ts'

export const IN_FILES = { path: 'inbox/in-files', load: async () => (await withLateTexts(import('./pages/InFiles.tsx'), 'inbox.why.file', 'runs.content')).InFiles }
