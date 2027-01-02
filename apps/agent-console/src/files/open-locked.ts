/** Loads what somebody needs who types in the password of a file: most files have none. */
import { withLateTexts } from '../i18n/index.ts'

export const OPEN_LOCKED = { path: 'files/open-locked', load: async () => (await withLateTexts(import('./OpenLocked.tsx'), 'files.locked')).OpenLocked }
