/**
 * Browser fixture of ../rules-focus.browser.test.ts: the rules of a run, with a server whose answers come in the order
 * that the test chooses. `window.happened()`: something happened in the project, so the page reads its lists again.
 * `window.counted(…)`: the run is read again, with these numbers.
 */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import type { RuleVerdictCounts, RuleVerdictState, RuleVerdictView } from '@nexgile/platform-client'
import type { SpecsClient } from '../../../hooks/useSpecsProject'
import type { RuleShown } from '../../model'
import { RulesChecked } from '../../RulesChecked'

setupI18n([initReactI18next])

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const rule = (n: number, state: RuleVerdictState): RuleVerdictView => ({
  id: id(n),
  ref: `REQ-REM-00${n}`,
  text: 'The reminder fee is 4.00 euros.',
  under: 'Reminders, Requirements',
  documentId: null,
  feature: null,
  state,
  reason: 'rounds',
  versions: [{ text: 'The reminder fee is 4.00 euros.', verdict: 'wrong', says: '', why: '', needs: null, at: '2026-12-29T10:00:00.000Z' }],
  code: [],
  checkedAt: null,
  commit: null,
  point: null,
  suggested: false,
  turnedDown: false,
  changedSince: false,
  decidedBy: null,
  decidedAt: null,
})

let rules = [rule(1, 'person'), rule(2, 'to_accept')]
const client = {
  call: async (name: string, input: { params: { verdictId?: string }; query?: { state?: RuleVerdictState } }) => {
    await new Promise((resolve) => setTimeout(resolve, 20))
    if (name === 'specs.ruleVerdicts.list') return { items: rules.filter((r) => !input.query?.state || r.state === input.query.state), next: null, mayDecide: true }
    if (name !== 'specs.ruleVerdicts.decide') throw new Error(`no answer for ${name}`)
    rules = rules.map((r) => (r.id === input.params.verdictId ? { ...r, state: 'decided' } : r))
    return rules.find((r) => r.id === input.params.verdictId)
  },
} as unknown as SpecsClient

const COUNTS: RuleVerdictCounts = { all: 2, open: 0, agree: 0, writtenAgain: 0, toAccept: 1, person: 1, decided: 0, skipped: 0 }

function Page() {
  const [seq, setSeq] = useState(0)
  const [counts, setCounts] = useState(COUNTS)
  const [shown, setShown] = useState<RuleShown | null>(null)
  Object.assign(window, { happened: () => setSeq((n) => n + 1), counted: (over: Partial<RuleVerdictCounts>) => setCounts({ ...COUNTS, ...over }) })
  return <RulesChecked client={client} params={{ orgId: id(11), projectId: id(12), runId: id(13) }} run={{ state: 'done', rules: counts }} place={{ orgSlug: 'acme-dev', projectKey: 'POL' }} seq={seq} shown={shown} onShow={setShown} onDecided={() => {}} />
}

createRoot(document.getElementById('root')!).render(<Page />)
