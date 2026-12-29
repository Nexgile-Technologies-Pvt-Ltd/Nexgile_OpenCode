/** OLD-7 test data: what was published of a made-up insurer's old system. */
import type { OldSystemFilesView, OldSystemForm, OldSystemHolds, OldSystemPublication } from '@nexgile/platform-client'
import { AT, OLIVIA, uid } from '../../parity/__tests__/fixtures'

export { AT, OLIVIA, uid }
export const SYSTEM = uid(1)
export const PUBLICATION = uid(40)
export const CLAIMS = { id: uid(21), title: 'Claims', rules: 1_204 }
export const PREMIUMS = { id: uid(22), title: 'Premiums', rules: 1 }

export const holds = (over: Partial<OldSystemHolds> = {}): OldSystemHolds => ({ rules: 8_420, all: 8_420, confirmed: 148, areas: 610, differences: 266, hidden: 3, toAccept: 0, figure: { share: 0.94, from: 0.9, to: 0.97, graded: 148 }, ...over })
export const file = (form: OldSystemForm, bytes = 1_300_000) => ({ form, name: `policy-administration-3.${form === 'pages' ? 'zip' : form === 'excel' ? 'xlsx' : form}`, bytes, sha256: { pages: 'a', excel: 'b', pdf: 'c', json: 'd' }[form].repeat(64) })
export const publication = (over: Partial<OldSystemPublication> = {}): OldSystemPublication => ({
  id: PUBLICATION,
  number: 3,
  state: 'ready',
  failure: null,
  failedRule: null,
  forms: ['pages', 'excel', 'pdf', 'json'],
  rules: 'all',
  areas: null,
  by: OLIVIA,
  createdAt: AT,
  holds: holds(),
  changes: { since: AT, new: 14, words: 3, state: 0, gone: 0 },
  check: 'ab12-cd34-ef56',
  files: [file('pages'), file('excel'), file('pdf'), file('json')],
  mayDownload: true,
  expiresAt: AT,
  ...over,
})
export const view = (over: Partial<OldSystemFilesView> = {}): OldSystemFilesView => ({ enabled: true, system: { id: SYSTEM, name: 'Policy administration' }, areas: [CLAIMS, PREMIUMS], names: false, mayName: false, publications: [publication()], ...over })
