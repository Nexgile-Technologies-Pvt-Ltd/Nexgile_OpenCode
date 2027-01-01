/** Browser fixture of ../found-more.browser.test.ts: the searches and the lists of Specs that show only the first of what fits, each with a service that has `page.there` of everything. */
import { useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next, useTranslation } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { KnowledgeFile, OpenConnectionNode, TestCaseSummary, UrgentFix } from '@nexgile/platform-client'
import { flagsStore } from '../../../../shell/flags'
import AgentMissesAi from '../../../agent/AgentMissesAi'
import { RequestReviewDialog } from '../../../approvals/RequestReviewDialog'
import { ConnectionDetail } from '../../../connections/ConnectionDetail'
import { useTreeSearch } from '../../../contents/useSpecTree'
import { AlarmIncidents } from '../../../feedback/AlarmIncidents'
import type { SpecsClient } from '../../../hooks/useSpecsProject'
import { item } from '../../../parity/__tests__/fixtures'
import { ProofDialog } from '../../../parity/dialogs'
import { RuleDialog } from '../../../parity/runs/dialogs'
import { LinkTest } from '../../../items/ItemLines'
import { StateForm } from '../../../knowledge/FileState'
import { MoveKnowledgeDialog } from '../../../knowledge/PageWindows'
import { useFindFiles } from '../../../knowledge/useFileActions'
import { FinishForm } from '../../../urgent/FinishForm'
import { FOUND_MORE, FirstChoices } from '../../FoundMore'

export interface FoundMorePage {
  /** So many of everything fit. */
  there: number
  /** What was asked for, in order. */
  asked: [string, Record<string, unknown>][]
}
const page = window as unknown as FoundMorePage
page.there = 0
page.asked = []
setupI18n([initReactI18next])
flagsStore.readOffByDefault = () => 'on'

const ID = (n: number) => `01a2273d-97a2-7000-8000-${String(n).padStart(12, '0')}`
const DAY = '2026-12-20T10:00:00.000Z'
const testCase = (n: number) => ({ id: ID(n), key: `TC-${n}`, title: `Case ${n}`, status: 'approved' }) as unknown as TestCaseSummary
const file = (n: number) => ({ id: ID(n), name: `Page ${n}`, kind: 'note', status: 'ready', folderId: null, source: null }) as unknown as KnowledgeFile
const ONE: Partial<Record<string, (n: number) => unknown>> = {
  'specs.testCases.list': testCase,
  'specs.knowledge.project.list': file,
  'specs.parity.items': (n) => item({ id: ID(n), level: 'feature' }),
  'specs.themeAnswers.reports': (n) => ({ id: ID(n), key: `FB-${n}`, title: '', words: [`Words ${n}`], quoteIds: [ID(n)], quoted: true, cut: false }),
  'ai.connections.list': (n) => ({ id: ID(n), slug: `c${n}`, name: `Connection ${n}`, workspaceScope: 'all' }),
  'incidents.list': (n) => ({ id: ID(n), number: n, title: `Incident ${n}`, state: 'failed', found: null, cause: null, beganAt: DAY }),
}
const client = {
  call: async (route: string, { query = {} }: { query?: { limit?: number } & Record<string, unknown> }) => {
    page.asked.push([route, query])
    if (route === 'specs.contents.search') return { documents: Array.from({ length: Math.min(page.there, 200) }, (_, n) => ({ id: ID(n), parts: [] })), more: Math.max(0, page.there - 200) }
    if (route === 'specs.themes.get') return { theme: { description: 'What it is about' } }
    // Dana is every owner but those of `nobody`
    if (route === 'specs.codeOwners.ofSpec') return { owners: Array.from({ length: page.there }, (_, n) => [{ name: `@acme/team-${n + 1}`, links: 1, people: [{ id: ID(800), name: 'Dana' }] }, { name: `@acme/nobody-${n + 1}`, links: 1, people: [] }]).flat() }
    // only the project has files here
    const one = ONE[route]
    const length = one ? page.there : 0
    return { items: Array.from({ length: Math.min(length, query.limit ?? length) }, (_, n) => one!(n + 1)), nextCursor: length > (query.limit ?? length) ? 'next' : null, total: length }
  },
} as unknown as SpecsClient
const at = { client, orgId: ID(900), projectId: ID(901) }
const nothing = () => {}

function Files() {
  const findFiles = useFindFiles(client, { orgId: at.orgId, projectId: at.projectId })
  return <StateForm file={{ id: ID(1), name: 'Page 1', documentState: { state: 'replaced' }, replacedBy: null } as never} busy={false} error={null} findFiles={findFiles} onSave={nothing} onCancel={nothing} />
}
function Tree() {
  const { t } = useTranslation()
  const { hits, cut } = useTreeSearch(client, at.orgId, at.projectId, 'refund', TREE)
  return <output>{hits === null ? '' : `${hits.size} documents. ${cut === null ? '' : t(FOUND_MORE, { count: cut })}`}</output>
}
const TREE = {} as never
const THEME: OpenConnectionNode = { ref: 'theme:1', kind: 'theme', key: 'TH-1', title: 'A theme', state: null, fact: null, place: {} }
const fix = { id: ID(5), version: 1, draft: null, report: null } as unknown as UrgentFix

const SHOWN: Record<string, () => ReactNode> = {
  urgent: () => <FinishForm {...at} testsOn fix={fix} busy={false} orgSlug="acme" projectKey="SHOP" onFinish={nothing} onWithdraw={nothing} />,
  proof: () => <ProofDialog {...at} planId={ID(902)} item={item()} onClose={nothing} onDone={nothing} />,
  line: () => <LinkTest find={async (words) => { const { items, nextCursor } = await client.call('specs.testCases.list', { params: { orgId: at.orgId, projectId: at.projectId }, query: { limit: 20, q: words } }); return { items, isMore: nextCursor !== null } }} linked={new Set([ID(1)])} busy={null} onPick={async () => true} onClose={nothing} />,
  replaced: () => <Files />,
  move: () => <MoveKnowledgeDialog folders={[]} item={{ kind: 'page', fileId: ID(1), folderId: null, documentId: 'd', name: 'Page 1', contentType: 'text/markdown', status: 'ready', below: 0, needs: null, connected: false }} from={null} findPages={(query) => client.call('specs.knowledge.project.list', { params: { orgId: at.orgId, projectId: at.projectId }, query: { query, kind: 'note', limit: 50 } })} move={async () => {}} onClose={nothing} />,
  rule: () => <RuleDialog client={client} params={{ orgId: at.orgId, projectId: at.projectId, planId: ID(902) }} onClose={nothing} onStale={nothing} onSaved={nothing} />,
  tree: () => <Tree />,
  said: () => <ConnectionDetail org={{ orgId: at.orgId, slug: 'acme' } as never} project={{ id: at.projectId, key: 'SHOP' } as never} client={client} answer={{ of: 'theme:1', nodes: [THEME], edges: [], groups: [], missing: [], closed: [] }} node={THEME} words={{ t: i18n.t as never, locale: 'en', now: Date.parse(DAY) }} onOpen={nothing} />,
  incidents: () => <AlarmIncidents client={client} orgId={at.orgId} orgSlug="acme" itemId={ID(3)} seen="" now={Date.parse(DAY)} />,
  review: () => <RequestReviewDialog target={{ client, orgId: at.orgId, specId: ID(4) }} step={{ file: 'requirements.md', phase: 'requirements' } as never} approvers={[{ userId: ID(800), displayName: 'Dana' }, { userId: ID(801), displayName: 'Kim' }] as never} selfId={ID(801)} onClose={nothing} onDone={nothing} />,
  connections: () => <AgentMissesAi org={{ orgId: at.orgId, slug: 'acme' } as never} missing="none" client={client} />,
  choices: () => <FirstChoices items={Array.from({ length: page.there }, (_, n) => n + 1)} most={3}>{(n) => <button key={n} type="button">{`Model ${n}`}</button>}</FirstChoices>,
}

function Fixture() {
  const [shown, setShown] = useState<string | null>(null)
  return (
    <>
      {Object.keys(SHOWN).map((name) => <button key={name} type="button" onClick={() => setShown(name)}>{`Open ${name}`}</button>)}
      {shown && <main key={shown}>{SHOWN[shown]!()}</main>}
    </>
  )
}

createRoot(document.getElementById('root')!).render(<Fixture />)
