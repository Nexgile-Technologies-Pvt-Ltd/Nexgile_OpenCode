/**
 * Browser fixture of ../tree-approval.browser.test.ts, and the page with the made-up tree to look at: the run view with a service in memory.
 * `?plan=areas`: the dialog that plans a run with `specs.full_depth` off, `?plan=check` the one of a check; `?words`: a strong and a quick model to choose from; `?model`: the dialog that changes the word of a run; `?new`: of a product without code; `?paged`: of one whose first pages were there before its code, `?paged=all` of one with a page of each feature, `?compares=2`: with so many new files and tickets, `?paged=designs` with four pages of the system's design to write; `?features=400`: a tree of that size; `?as=viewer|editor`; `?rest`: a part is written; `?budget=2`. `window.service` is the service.
 */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import type { RecoveryRun, SpecProjectDetail } from '@nexgile/platform-client'
import { flagsStore } from '../../../../shell/flags'
import type { CurrentOrg } from '../../../../shell/OrgRoute'
import { FirstWeekSaid, type FirstWeekAnswer } from '../../../automations/FirstWeek'
import { SideSheetHost } from '../../../components/SideSheet'
import { CheckDialog, ModelDialog, PlanDialog } from '../../dialogs'
import { TreeApproval } from '../../TreeApproval'
import { bigTree, newTree, plannedTree, tree, treeId, treeRun, TreeService, TWO_MODELS } from '../tree-fixtures'

setupI18n([initReactI18next])
flagsStore.isOn = () => true

const query = new URLSearchParams(window.location.search)
flagsStore.isSetOn = () => query.get('plan') !== 'areas'
const size = Number(query.get('features') ?? 0)
const as = query.get('as')
const isApproved = query.has('approved')
const budget = query.get('budget')
const first = {
  ...(size > 0 ? bigTree(size) : query.has('new') ? newTree() : query.has('paged') ? plannedTree(query.get('paged') !== '') : tree()),
  ...(query.has('compares') ? { toCompare: Number(query.get('compares')) } : {}),
  ...(budget === null ? {} : { budgetUsd: budget === '' ? null : Number(budget) }),
  ...(as === 'viewer' ? { allowed: [], approvers: ['Eddie Editor', 'Olivia Owner'] } : as === 'editor' ? { allowed: ['change', 'ask', 'approve'] as never, approvers: ['Olivia Owner'] } : {}),
}
const service = new TreeService(first, treeRun({ ...(query.has('rest') ? { state: 'paused', pause: 'part' } : {}), ...(query.get('paged') === 'designs' ? { pages: { waiting: 4, running: 0, done: 0, failed: 0, left_out: 0 } } : {}) }))
if (query.has('words')) service.words = TWO_MODELS
const org = { orgId: treeId(0xa1), slug: 'acme-dev' } as CurrentOrg
const project = { id: treeId(0xa2), key: 'SHOP', name: 'Outdoor shop' } as SpecProjectDetail

function Page() {
  const [seq, setSeq] = useState(0)
  const [run, setRun] = useState(service.run)
  const [asked, setAsked] = useState(0)
  const [answers, setAnswers] = useState<readonly FirstWeekAnswer[]>([])
  Object.assign(window, { service, happened: () => { setRun(service.run); setSeq((n) => n + 1) } })
  const read = async () => setRun(service.run)
  return (
    <main style={{ height: '100vh', overflow: 'auto' }}>
      <div style={{ position: 'relative' }}>
        <SideSheetHost />
        <div style={{ padding: 24 }}>
          <h1 className="sr-only">Outdoor shop</h1>
          {isApproved ? (
            <TreeApproval org={org} project={project} client={service.client} params={{ orgId: org.orgId, projectId: project.id, runId: run.id }} run={run} userId={treeId(0xe1)} seq={seq} isReading />
          ) : run.state === 'planned' || run.state === 'paused' ? (
            <TreeApproval org={org} project={project} client={service.client} params={{ orgId: org.orgId, projectId: project.id, runId: run.id }} run={run} userId={treeId(0xe1)} seq={seq} onApproved={(now, switched) => { setRun(now); setAnswers(switched) }} onReadRun={read} onDiscard={() => setAsked((n) => n + 1)} />
          ) : (
            <>
              <p data-run-state={run.state}>The run works.</p>
              <FirstWeekSaid answers={answers} orgSlug={org.slug} projectKey={project.key} />
            </>
          )}
          <span data-discards={asked} />
        </div>
      </div>
    </main>
  )
}

/** The dialog with one repository, and a run that is made of what it sends. */
function Plan() {
  const [sent, setSent] = useState<unknown[]>([])
  const Dialog = query.get('plan') === 'check' ? CheckDialog : PlanDialog
  const call = (name: string, input: { body?: unknown }) => {
    if (name === 'specs.repositories.list') return Promise.resolve({ items: [{ id: treeId(0xb1), fullName: 'outdoor/shop', removed: false }], nextCursor: null })
    if (name === 'specs.modelWords.get') return Promise.resolve(service.words)
    setSent((all) => [...all, input.body])
    return Promise.resolve(service.run)
  }
  return (
    <main>
      <p data-plan-sent={sent.length}>{JSON.stringify(sent)}</p>
      <Dialog client={{ call } as never} params={{ orgId: org.orgId, projectId: project.id }} may={{ maySetBudget: true }} onClose={() => {}} onStale={() => {}} onPlanned={() => {}} />
    </main>
  )
}

/** The dialog that changes the word of a run, which somebody else can change too. */
function Model() {
  const [run, setRun] = useState<RecoveryRun>(() => {
    service.run = { ...service.run, spentUsd: 3, model: { word: 'recommended', mayBeWeaker: false, models: { strong: 'large-model' }, away: [], did: [], estimates: { quick: { lowUsd: 3.2, highUsd: 6 }, recommended: { lowUsd: 9, highUsd: 14 }, strong: { lowUsd: 12, highUsd: 19 } } } }
    return service.run
  })
  const [isOpen, setOpen] = useState(true)
  Object.assign(window, { service })
  return (
    <main>
      <p data-model-word={run.model!.word} data-model-weaker={String(run.model!.mayBeWeaker)} />
      {isOpen && <ModelDialog client={service.client} params={{ orgId: org.orgId, projectId: project.id, runId: run.id }} words={TWO_MODELS} run={{ spentUsd: run.spentUsd, model: run.model! }} isUnpriced={query.has('unpriced')} onClose={() => setOpen(false)} onStale={() => setRun(service.run)} onSaved={(now) => { setRun(now); setOpen(false) }} />}
    </main>
  )
}

createRoot(document.getElementById('root')!).render(query.has('plan') ? <Plan /> : query.has('model') ? <Model /> : <Page />)
