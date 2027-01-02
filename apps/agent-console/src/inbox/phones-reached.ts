/** Which telephones a request reaches, below its values. It is loaded with the first request that reaches one. */
import { withLateTexts } from '../i18n/index.ts'

export const PHONES_REACHED = { path: 'inbox/phones', load: async () => (await withLateTexts(import('./pages/PhonesReached.tsx'), 'inbox.phone')).PhonesReached }
