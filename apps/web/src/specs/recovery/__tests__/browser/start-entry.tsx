/**
 * Browser fixture of ../start.browser.test.ts, and the start of a run to look at, with a service in memory. `?of=` one of `STARTS`; `?as=` a role
 * (`owner`, `editor`, `viewer`: who may start none); `?words`: the project has several models; `?refused`: somebody else was faster; `?last=done|stopped`.
 */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import type { RecoveryStart, SpecProjectDetail } from '@nexgile/platform-client'
import { flagsStore } from '../../../../shell/flags'
import { StartForm, StartReader } from '../../StartForm'
import { STARTS } from '../start-fixtures'
import { treeId, treeRun, TWO_MODELS } from '../tree-fixtures'

setupI18n([initReactI18next])
flagsStore.isOn = () => true
flagsStore.isSetOn = () => true

const query = new URLSearchParams(window.location.search)
const as = query.get('as') ?? 'owner'
const first = STARTS[(query.get('of') ?? 'one') as keyof typeof STARTS]
let language: RecoveryStart['language'] | null = null
const project = { id: treeId(0xa2), key: 'SHOP', name: 'Outdoor shop', allowed: as === 'owner' ? ['project.manage', 'repositories.manage'] : [] } as unknown as SpecProjectDetail
const made = { sent: [] as Array<{ name: string; body: unknown; key: string | undefined }>, before: undefined as (() => unknown) | undefined, letGo: undefined as (() => void) | undefined }
Object.assign(window, { made })

const client = {
  call: async (name: string, input: { body?: unknown }, options?: { idempotencyKey?: string }) => {
    if (name === 'specs.modelWords.get') return query.has('words') ? TWO_MODELS : { canChoose: false, isSet: false, words: null }
    if (name === 'specs.writingStandard.get') return { requirementIds: 'numbered', terminology: false, behaviourRules: false, language: 'en', sourceRequired: false }
    if (name === 'specs.writingStandard.put') {
      made.sent.push({ name, body: input.body, key: options?.idempotencyKey })
      language = (input.body as { language: RecoveryStart['language'] }).language
      return input.body
    }
    made.sent.push({ name, body: input.body, key: options?.idempotencyKey })
    await made.before?.()
    if (query.has('refused') && made.sent.length === 1) throw Object.assign(new Error('refused'), { code: 'conflict', status: 409, details: { reason: 'recovery_active', runId: treeId(0xd9) } })
    return name === 'specs.oldSystem.create' ? { system: { id: treeId(0xb7), name: 'Order desk' } } : treeRun()
  },
}

function Page() {
  const [said, setSaid] = useState<string[]>([])
  const say = (word: string) => setSaid((all) => [...all, word])
  const start = language ? { ...first, language, sourcesLanguage: undefined } : first
  return (
    <main style={{ padding: 16 }}>
      <h1 className="sr-only">Outdoor shop</h1>
      <p data-said="">{said.join(' ')}</p>
      {as === 'viewer' ? (
        <StartReader starters={query.has('nobody') ? [] : ['Eddie', 'Olivia']} />
      ) : (
        <StartForm
          client={client as never} params={{ orgId: treeId(0xa1), projectId: project.id }} userId={treeId(0xe1)} place={{ orgSlug: 'acme-dev', project }} start={start}
          may={{ maySetBudget: as === 'owner' }} onStale={() => say('stale')} onStarted={() => say('started')} onCancel={query.has('back') ? () => say('cancelled') : null}
        />
      )}
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<Page />)
