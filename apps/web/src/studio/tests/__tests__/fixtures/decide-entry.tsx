/**
 * Browser fixture of ../decide.browser.test.ts: one open case that two people decided in two ways, one of them with a reason, and today's rule,
 * which somebody else can change (`window.rule`). The answers are those of the service: what the rule said on the page has to be what it says now.
 */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import type { StudioTestCase } from '@nexgile/platform-client'
import { setupI18n } from '@nexgile/shared/i18n'
import { errorAnswer, fakeFetch, IDS } from '../../../../shell/__tests__/fake-fetch'
import { createWebPlatformClient } from '../../../../shell/platform'
import { CaseCard } from '../../CaseCard'
import type { Field } from '../../values'

setupI18n([initReactI18next])

export interface DecidePage {
  /** Somebody changes the rule. The page learns of it when it reads the case again. */
  rule(allowed: boolean): void
  /** The page reads the case again by itself. */
  read(): void
  sent: Array<{ who: string; right?: unknown; said?: number }>
}
const page = window as unknown as DecidePage
page.sent = []

const decision: Field[] = [{ id: 'allowed', title: 'Allowed', type: 'boolean', values: [] }, { id: 'reason', title: 'Reason', type: 'string', values: [] }]
const says = (allowed: boolean): NonNullable<StudioTestCase['now']> => ({ decision: { allowed, reason: allowed ? 'It is paid.' : 'It is too late.' }, row: 'one', result: null, message: null })
let rule = says(false)
let there: StudioTestCase = {
  id: '0123456789abcdef', state: 'open', because: 'two_decisions', locked: false, revision: 1, input: { amount: '1200.00' }, start: null, day: null,
  said: [{ decision: { allowed: true }, day: null, times: 1 }, { decision: { allowed: false, reason: 'Too late' }, day: null, times: 1 }],
  right: null, whoWasRight: null, decidedBy: null, decidedAt: null, note: '', addedAt: '2027-03-01T08:00:00.000Z', now: rule, run: null,
}
const { fetch } = fakeFetch(({ body }) => {
  const asked = body as DecidePage['sent'][number]
  page.sent.push(asked)
  if (asked.who === 'rule' && JSON.stringify(asked.right) !== JSON.stringify(rule.decision)) return errorAnswer(409, 'conflict', { reason: 'rule_changed' })
  there = { ...there, state: 'ready', because: null, revision: 2, right: { allowed: true }, whoWasRight: 'other', decidedAt: there.addedAt }
  return { status: 200, body: there }
})
const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })

function Page() {
  const [one, setOne] = useState(there)
  page.rule = (allowed) => void (rule = says(allowed))
  page.read = () => setOne((there = { ...there, now: rule }))
  return (
    <ul>
      <CaseCard
        client={client} params={{ orgId: IDS.acme, projectId: IDS.created, setId: IDS.beta }} one={one} number={1} fields={{ input: [], decision }} kind="rule" mayDecide onChanged={setOne}
        onOutdated={() => page.read()}
      />
    </ul>
  )
}
createRoot(document.getElementById('root')!).render(<Page />)
