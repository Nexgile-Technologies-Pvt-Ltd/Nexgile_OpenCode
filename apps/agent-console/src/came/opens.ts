/** The parts that come when something has come for a case: seldom, so no page brings them along. */
import { withLateTexts } from '../i18n/index.ts'

/** For whoever is asked in the run. Above the buttons of an approval it stands with the rest that nobody may miss (`inbox/read-first.ts`). */
export const CAME = { path: 'came/notice', load: async () => (await withLateTexts(import('./pages/CameNotice.tsx'), 'came', 'files', 'inbox.files', 'inbox.values')).CameNotice }
/** In the place of the yes, when something came while the page was open. */
export const MEANWHILE = { path: 'came/meanwhile', load: async () => (await withLateTexts(import('./pages/Meanwhile.tsx'), 'came')).Meanwhile }
/** On the page of a run for whose case something came. */
export const CAME_LATER = { path: 'came/later', load: async () => (await withLateTexts(import('./pages/CameLater.tsx'), 'came', 'files', 'inbox.files', 'inbox.values')).CameLaterOf }
