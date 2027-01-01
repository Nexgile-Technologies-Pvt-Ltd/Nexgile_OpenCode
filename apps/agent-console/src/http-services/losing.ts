import { withLateTexts } from '../i18n/index.ts'

/** What stands in the question before a connection is removed. Nobody needs its code before they press the button. */
export const LOSING = { path: 'connections/losing', load: async () => (await withLateTexts(import('./pages/Losing.tsx'), 'connect', 'connections.map')).Losing }
