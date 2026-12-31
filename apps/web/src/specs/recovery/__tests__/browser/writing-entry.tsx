/**
 * Browser fixture of ../writing-board.browser.test.ts, and the page with made-up data to look at: a long run while it works, with a service in memory.
 * `?as=viewer`, `?as=other` (somebody else started it); `?state=paused`; `?branches=60`; `?pages=1000`; `?empty`; `?empty&compares`: it writes none, and only compares what is new; `?first` (nothing came yet);
 * `?long` (names of 200 characters); `?new` (a product that nobody built); `?view`: the whole page of the run around it (`RunView`). `window.service` is the service; `window.other(state)` has the run be in another state.
 */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import type { RecoveryRun, SpecProjectDetail } from '@nexgile/platform-client'
import { SecondaryButton } from '../../../../pages/page-parts'
import { flagsStore } from '../../../../shell/flags'
import type { CurrentOrg } from '../../../../shell/OrgRoute'
import { SideSheetHost } from '../../../components/SideSheet'
import type { RecoveryQuery } from '../../model'
import { RunView } from '../../RunView'
import { WritingBoard } from '../../WritingBoard'
import { treeId } from '../tree-fixtures'
import { EDDIE, HELPERS, manyBranches, manyPages, NEW_PAGES, newWork, OLIVIA, pages, PAGES, work, WorkService, writing } from '../work-fixtures'

setupI18n([initReactI18next])
flagsStore.isOn = () => true
flagsStore.isSetOn = () => true

const query = new URLSearchParams(window.location.search)
const isPaused = query.get('state') === 'paused'
const count = Number(query.get('pages') ?? 0)
const LONG = `Überweisung & Größe 🛒 <b>fett</b> شراء ${'sehr langer Name '.repeat(12)}`.slice(0, 200)
const isNew = query.has('new')
const now = isNew ? newWork() : query.has('branches') ? manyBranches(Number(query.get('branches'))) : work(isPaused ? { state: 'paused', helpers: HELPERS.map((h) => ({ ...h, state: h.state === 'running' ? 'waiting' : h.state, doing: null })) } : {})
const ready = count > 0 ? pages({ pages: manyPages(Math.min(300, count)), more: Math.max(0, count - 300) }) : query.has('empty') ? pages({ written: { features: 0, designs: 0, requirements: 0, criteria: 0, edges: 0, differs: 0 }, pages: [] }) : pages()
if (isNew) ready.pages = NEW_PAGES
if (query.has('long')) {
  now.helpers = now.helpers.map((h) => ({ ...h, name: LONG }))
  ready.pages = PAGES.map((p) => ({ ...p, title: LONG }))
}
if (query.get('as') === 'other') ready.pages = ready.pages.map((p) => (p.state === 'taken' ? p : { ...p, mayRead: false, proposal: null }))
if (query.has('empty')) now.features = { written: 0, all: 23 }
const service = new WorkService(now, ready)
if (query.get('as') === 'viewer') service.report.put({ allowed: [] })
if (query.has('empty')) service.report.put({ lines: [] })
if (query.has('first')) service.before = () => { throw Object.assign(new Error('no line'), { code: 'network', status: 0 }) }
const org = { orgId: treeId(0xa1), slug: 'acme-dev' } as CurrentOrg
const project = { id: treeId(0xa2), key: 'SHOP', name: 'Outdoor shop', allowed: ['document.read', 'document.edit'], myRole: 'editor' } as unknown as SpecProjectDetail
const params = { orgId: org.orgId, projectId: project.id, runId: writing().id }

function Board() {
  const [run, setRun] = useState<RecoveryRun>(() => writing({ ...(isNew ? { isNew: true, pages: undefined, map: undefined } : {}), ...(query.get('as') === 'viewer' ? { allowed: [] } : {}), ...(query.has('compares') ? { pages: undefined, map: undefined, areas: { waiting: 0, running: 0, done: 0, failed: 0, left_out: 0 } } : {}), startedBy: query.get('as') === 'other' ? OLIVIA : EDDIE, ...(isPaused ? { state: 'paused', pause: 'person', areas: { waiting: 3, running: 0, done: 2, failed: 0, left_out: 0 } } : {}) } as Partial<RecoveryRun>))
  const [asked, setAsked] = useState(0)
  Object.assign(window, { service, other: (state: RecoveryRun['state']) => setRun((r) => ({ ...r, state })), asked })
  return (
    <WritingBoard org={org} project={project} client={service.client} params={params} run={run} userId={EDDIE.id} seq={0} isUnpriced={false} notices={null} onReadRun={() => setAsked((n) => n + 1)} buttons={query.get('as') === 'viewer' ? null : <SecondaryButton>Pause</SecondaryButton>}>
      <p>Everything else about the run</p>
    </WritingBoard>
  )
}

/** The page of the run reads the run itself, over the same line as the board in it. */
function View() {
  const [seq, setSeq] = useState(0)
  const [client] = useState(() => ({
    call: async (name: string, ...rest: unknown[]) => {
      if (name !== 'specs.recovery.get' && name !== 'specs.recovery.areas') return (service.client.call as (...all: unknown[]) => Promise<unknown>)(name, ...rest)
      await service.before(name)
      return name === 'specs.recovery.get' ? writing() : { items: [], next: null }
    },
  }) as unknown as typeof service.client)
  Object.assign(window, { service, happened: () => setSeq((n) => n + 1) })
  return <RunView org={org} project={project} client={client} runId={params.runId} userId={EDDIE.id} seq={seq} query={{ show: 'all', repository: null, owner: null } as RecoveryQuery} onQuery={() => {}} onChanged={() => {}} />
}

createRoot(document.getElementById('root')!).render(
  <main style={{ height: '100vh', overflow: 'auto' }}>
    <div style={{ position: 'relative' }}>
      <SideSheetHost />
      <div style={{ padding: 24 }}>
        <h1 className="sr-only">Writing the specification of the shop</h1>
        {query.has('view') ? <View /> : <Board />}
      </div>
    </div>
  </main>,
)
