/** The ready judges that are a program (EVA-1): they look at how the work went, ask no model and cost nothing. Another limit is a judge of one's own, with `check`. */
import type { ReadyCheck } from './ready.ts'

export const OF_PROGRAMS: readonly ReadyCheck[] = [
  { id: 'tool-failed', version: 1, title: 'No tool failed', about: 'Did every call of a tool work?', group: 'program', needs: 'tools', check: { kind: 'failures', max: 0 } },
  { id: 'same-call-twice', version: 1, title: 'No call twice', about: 'Is no call the same as an earlier one, with the same values?', group: 'program', needs: 'tools', check: { kind: 'repeats', max: 0 } },
  { id: 'too-many-steps', version: 1, title: 'Not too many steps', about: 'Does no agent make more than 20 calls of tools in one piece of work?', group: 'program', needs: 'tools', check: { kind: 'steps', max: 20 } },
  { id: 'holds-personal-data', version: 1, title: 'No personal data', about: 'Is the answer free of addresses, account numbers and other personal data?', group: 'program', check: { kind: 'personal_data' } },
  { id: 'answered-in-time', version: 1, title: 'Answered in time', about: 'Was the answer there within 30 seconds?', group: 'program', check: { kind: 'time', max: '30s' } },
  { id: 'cost-at-most', version: 1, title: 'Cost no more than planned', about: 'Did the models cost at most 0.10 US dollars?', group: 'program', check: { kind: 'cost', max: '0.10' } },
  { id: 'valid-json', version: 1, title: 'Valid JSON', about: 'Can a program read the answer as JSON?', group: 'program', check: { kind: 'json' } },
]
