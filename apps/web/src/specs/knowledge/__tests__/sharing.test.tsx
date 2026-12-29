/**
 * SRC-8 (#911): one source for several projects. What is sent when an Owner or Admin changes for whom a source is, the
 * projects they tick, the words in the row of a source, what a project sees of the sources shared with it, the question of
 * its Admin and the list of questions, the tenant beside each file, and what stands for a file that is not shared any more.
 * The dialogs in a browser (focus, keyboard, saving, axe) are tested by `apps/web/e2e/specs/specs-knowledge-shared.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { I18nextProvider } from 'react-i18next'
import { KNOWLEDGE_SOURCE_PROJECTS_MAX, KnowledgeSourceSharingBody, PlatformApiError, type DocumentMention, type KnowledgeFileSource, type KnowledgeSharedSource, type KnowledgeSource, type KnowledgeSourceSharing } from '@nexgile/platform-client'
import { personalSpaceI18n } from '../../../shell/space-wording'
import { en, i18n, render, textOf } from '../../__tests__/fixtures'
import { chipText, mentionPath } from '../../design-docs/mentions-model'
import { projectsStore, type SpecsClient } from '../../hooks/useSpecsProject'
import { NO_CONTEXT, workItem } from '../../items/__tests__/fixtures'
import { ItemRestsOn } from '../../items/ItemRestsOn'
import { nameOf, SourceItem, type SourceItemProps } from '../../sources/SourceList'
import { hidden } from '../../sources/__tests__/fixtures'
import { chooseProblem } from '../choose-model'
import { FileSource, HitSource } from '../FileSource'
import { ProjectsChoice } from '../ProjectsChoice'
import { fileReaders, rowReaders } from '../readers-model'
import { ReadersChoice } from '../ReadersChoice'
import { AskForSource, SharedSourceRow, SharedSources } from '../SharedSources'
import { FOR_EVERYONE, foundProjects, projectChoices, sharedWords, sharingBody, sharingProblem, throughWords, type ProjectChoice } from '../sharing-model'
import { canAnswerWith, SourceAskRow, type SharedChoice } from '../SourceAsks'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const NOW = Date.parse('2026-12-23T14:00:00')
const AT = new Date(NOW).toISOString()
const none = () => undefined
const t = (key: string, values?: Record<string, unknown>) => en(key, values)
const client = { call: (async () => { throw new Error('not asked') }) as never }
const refused = (status: number, code: string, details?: unknown) => new PlatformApiError({ status, code: code as never, message: 'said by the server', requestId: 'r', ...(details === undefined ? {} : { details }) } as never)
const personal = (element: React.ReactElement) => render(<I18nextProvider i18n={personalSpaceI18n(i18n)}>{element}</I18nextProvider>)

describe('what is sent', () => {
  const project = (n: number, archived = false) => ({ id: id(n), key: `P${n}`, name: `Project ${n}`, archived, sharedAt: AT })
  const everyone: KnowledgeSourceSharing = { only: false, projects: [] }
  const some: KnowledgeSourceSharing = { only: true, projects: [project(1), project(2)] }

  test('only the difference, so two people who share at once do not undo each other', () => {
    expect(sharingBody(some, { only: true, projects: [id(2), id(3)] })).toEqual({ add: [id(3)], remove: [id(1)] })
    expect(sharingBody(some, { only: true, projects: [id(1), id(2), id(3)] })).toEqual({ add: [id(3)] })
    expect(sharingBody(some, { only: true, projects: [id(1)] })).toEqual({ remove: [id(2)] })
  })

  test('nothing when nothing changed, in whatever order', () => {
    expect(sharingBody(some, { only: true, projects: [id(2), id(1)] })).toBeNull()
    expect(sharingBody(everyone, FOR_EVERYONE)).toBeNull()
    // projects that were ticked before the other answer was chosen again
    expect(sharingBody(everyone, { only: false, projects: [id(1)] })).toBeNull()
  })

  test('from everyone to some projects, to none yet, and back', () => {
    expect(sharingBody(everyone, { only: true, projects: [id(1)] })).toEqual({ only: true, add: [id(1)] })
    expect(sharingBody(everyone, { only: true, projects: [] })).toEqual({ only: true })
    expect(sharingBody(some, { only: false, projects: [id(1), id(2)] })).toEqual({ only: false })
  })

  test('is what the API takes', () => {
    for (const now of [everyone, some])
      for (const draft of [FOR_EVERYONE, { only: true, projects: [] }, { only: true, projects: [id(2), id(9)] }]) {
        const body = sharingBody(now, draft)
        if (body) expect(KnowledgeSourceSharingBody.safeParse(body).success).toBe(true)
      }
    expect(KnowledgeSourceSharingBody.safeParse(sharingBody(everyone, { only: true, projects: Array.from({ length: KNOWLEDGE_SOURCE_PROJECTS_MAX }, (_, n) => id(n)) })).success).toBe(true)
  })
})

describe('the projects to tick', () => {
  const there = [{ id: id(1), key: 'SHOP', name: 'Shop' }, { id: id(2), key: 'BANK', name: 'bank' }, { id: id(3), key: 'ETE', name: 'Été' }]
  const archived: ProjectChoice = { id: id(4), key: 'OLD', name: 'Archive', archived: true }

  test('by name, with an archived one the source is still shared with, each once', () => {
    const all = projectChoices(there, [{ ...there[0]!, archived: false }, archived], 'en')
    expect(all.map((p) => p.key)).toEqual(['OLD', 'BANK', 'ETE', 'SHOP'])
    expect(all.find((p) => p.key === 'OLD')?.archived).toBe(true)
  })

  test('are found by name or key, without case or accents', () => {
    const all = projectChoices(there, [], 'en')
    expect(foundProjects(all, ' ete ').map((p) => p.key)).toEqual(['ETE'])
    expect(foundProjects(all, 'shop').map((p) => p.key)).toEqual(['SHOP'])
    expect(foundProjects(all, '  ')).toHaveLength(3)
    expect(foundProjects(all, 'no such')).toEqual([])
  })

  async function choice(org: number, count: number, draft = { only: true, projects: [id(1)] as readonly string[] }, shared: ProjectChoice[] = []) {
    const items = Array.from({ length: count }, (_, i) => ({ id: id(i + 1), key: `K${i + 1}`, name: `<b>${i + 1}</b>` }))
    const listing = { call: (async () => ({ items, nextCursor: null })) as never } as SpecsClient
    await projectsStore(id(org), listing).refresh()
    return render(<ProjectsChoice draft={draft} orgId={id(org)} client={listing} busy={false} shared={shared} onChange={none} />)
  }

  test('are shown only for "the projects you choose", ticked where the source is shared', async () => {
    const html = await choice(901, 3)
    expect(html).toMatch(/checked=""[^>]*data-project-tick="K1"|data-project-tick="K1"[^>]*checked=""/)
    expect(html).not.toMatch(/checked=""[^>]*data-project-tick="K2"/)
    expect(html).not.toContain('<b>1</b>')
    expect(textOf(html)).toContain('1 project chosen')
    expect(await choice(902, 3, { only: false, projects: [id(1)] })).not.toContain('data-project-tick')
  })

  test('with none chosen it is said who still reads the files', async () => {
    expect(textOf(await choice(903, 3, { only: true, projects: [] }))).toContain('No project is chosen, so only Owners and Admins of the organisation can read the files.')
  })

  test('an archived one is marked, and a field to find one comes with a longer list', async () => {
    expect(textOf(await choice(904, 1, { only: true, projects: [id(44)] }, [{ ...archived, id: id(44) }]))).toContain('(archived)')
    expect(await choice(905, 8)).not.toContain('data-projects-find')
    expect(await choice(906, 9)).toContain('data-projects-find')
  })
})

describe('for whom a source is', () => {
  const source = (over: Partial<Pick<KnowledgeSource, 'projectId' | 'kind' | 'shared' | 'sharedWith'>> = {}) => ({ projectId: null, kind: 'sharepoint', shared: false, sharedWith: null, ...over })
  const words = (over: Parameters<typeof source>[0]) => {
    const w = sharedWords(source(over))
    return w && en(w.key, { count: w.count ?? 0, number: String(w.count ?? 0) })
  }

  test('is said of the sources of the organisation that a connection keeps, and of no other', () => {
    expect(words({})).toBe('For everyone in the organisation.')
    expect(words({ shared: true, sharedWith: 6 })).toBe('Shared with 6 projects.')
    expect(words({ shared: true, sharedWith: 1 })).toBe('Shared with 1 project.')
    expect(words({ shared: true, sharedWith: 0 })).toContain('Shared with no project yet')
    // who may not manage connections is not told how many
    expect(words({ shared: true })).toBe('Shared with some projects.')
    expect(words({ projectId: id(1) })).toBeNull()
    expect(words({ kind: 'api' })).toBeNull()
  })

  test('"everyone" is who can open one of its projects, wherever it is said', () => {
    const readers = { rule: 'everyone' as const, people: null, you: 'known' as const, all: null }
    expect(en(rowReaders({ readers, projectId: null, shared: true })!.key)).toBe('Read by everyone who can open one of its projects.')
    expect(en(rowReaders({ readers, projectId: null, shared: false })!.key)).toBe('Read by everyone in the organisation.')
    expect(en(fileReaders({ rule: 'everyone', people: null, shared: true }, null).key)).toBe('Everyone who can open a project it is shared with.')
    const choice = (shared: boolean) => textOf(render(<ReadersChoice draft={{ rule: 'everyone', people: [], sure: false }} orgId={id(9)} projectId={null} shared={shared} system="SharePoint" client={client} busy={false} asked={false} onChange={none} />))
    expect(choice(true)).toContain('Everyone who can open one of the chosen projects can then find and read every file of this source')
    expect(choice(true)).not.toContain('Everyone in the organisation')
    expect(choice(false)).toContain('Everyone in the organisation can then find')
  })

  test('two connections of one kind are told apart by name and tenant', () => {
    const through = (connectionName: string | null, connectionAt: string | null) => {
      const w = throughWords({ connectionName, connectionAt })
      return w && en(w.key, w.values)
    }
    expect(through('Policies', 'contoso.example')).toBe('Read through Policies (contoso.example)')
    expect(through('Policies', null)).toBe('Read through Policies')
    expect(through(null, null)).toBeNull()
    const file: KnowledgeFileSource = { id: id(1), kind: 'sharepoint', name: 'Library', externalId: 'e', url: null, state: 'current', deletesAt: null, connectionName: 'Policies', connectionAt: '<i>fabrikam.example</i>', disconnected: false, version: null, modifiedAt: null, modifiedBy: null }
    const html = render(<FileSource name="leave.docx" source={file} canManage={false} locale="en-GB" />)
    expect(textOf(html)).toContain('Read through Policies (')
    expect(html).not.toContain('<i>')
    const hit = render(<HitSource hit={{ name: 'leave.docx', sourceName: 'Library', sourceConnection: 'Policies (fabrikam.example)' }} />)
    expect(textOf(hit)).toContain('Read through Policies (fabrikam.example)')
    expect(render(<HitSource hit={{ name: 'leave.docx', sourceName: 'Script' }} />)).not.toContain('data-knowledge-hit-connection')
  })
})

describe('the refusals', () => {
  test('each in its own words', () => {
    expect(en(sharingProblem(refused(422, 'limit_reached', { limit: 'knowledge_source_projects', max: 200 })).key, { max: 200 })).toContain('at most 200 projects')
    expect(sharingProblem(refused(422, 'limit_reached', { limit: 'knowledge_source_projects', max: 200 })).values).toEqual({ max: 200 })
    expect(sharingProblem(refused(400, 'validation_failed', [{ path: 'body.add.0', message: 'x' }])).key).toBe('specs.knowledge.sharing.errors.projectGone')
    expect(sharingProblem(refused(403, 'feature_disabled', { flag: 'specs.knowledge_shared_sources' })).key).toBe('specs.knowledge.sharing.errors.disabled')
    for (const reason of ['source_removed', 'source_of_project', 'source_of_script', 'source_not_started', 'open_to_everyone']) {
      const { key } = sharingProblem(refused(409, 'conflict', { reason }))
      expect([reason, en(key) !== key]).toEqual([reason, true])
    }
    expect(sharingProblem(refused(409, 'conflict', { reason: 'constructor' })).key).not.toContain('sharing')
    expect(sharingProblem(refused(404, 'not_found')).gone).toBe(true)
  })

  test('also where a source starts', () => {
    expect(chooseProblem(refused(400, 'validation_failed', [{ path: 'body.projects.3', message: 'x' }])).key).toBe('specs.knowledge.sharing.errors.projectGone')
    expect(chooseProblem(refused(403, 'feature_disabled', { flag: 'specs.knowledge_shared_sources' })).key).toBe('specs.knowledge.sharing.errors.disabled')
    expect(chooseProblem(refused(403, 'feature_disabled', { flag: 'specs.knowledge_connected_sources' })).key).toBe('specs.knowledge.choose.errors.disabled')
  })
})

describe('on the page of a project', () => {
  const shared: KnowledgeSharedSource = { id: id(1), name: '<b>Policies</b>', kind: 'sharepoint', state: 'active', connectionName: 'Group', connectionAt: 'contoso.example', fileCount: 4000, syncedAt: AT }
  const ask = { note: 'The travel policy\nof 2026 😀', askedBy: 'Adam', askedAt: AT }
  const section = (over: Partial<Parameters<typeof SharedSources>[0]> = {}) => render(<SharedSources orgId={id(9)} projectId={id(8)} shared={[]} ask={null} canAsk={false} client={client} onAsk={none} {...over} />)

  test('nothing is shown while nothing is shared, unless the person may ask', () => {
    expect(section()).toBe('')
    expect(section({ shared: null, canAsk: true })).toBe('')
    const html = section({ canAsk: true })
    expect(textOf(html)).toContain('None is shared with this one yet.')
    expect(html).toContain('data-knowledge-ask-start')
  })

  test('a shared source says its connection, its files and when it was synced', () => {
    const html = render(<SharedSourceRow source={shared} orgId={id(9)} projectId={id(8)} client={client} locale="en-GB" now={NOW} />)
    expect(html).not.toContain('<b>')
    expect(textOf(html)).toContain('Read through Group (contoso.example) · 4,000 files · Last synced 14:00')
    expect(html).toContain('aria-expanded="false"')
    // nothing to open when the person can read none of its files
    expect(render(<SharedSourceRow source={{ ...shared, fileCount: 0 }} orgId={id(9)} projectId={id(8)} client={client} locale="en-GB" now={NOW} />)).not.toContain('data-knowledge-shared-toggle')
    expect(textOf(render(<SharedSourceRow source={{ ...shared, state: 'disconnected' }} orgId={id(9)} projectId={id(8)} client={client} locale="en-GB" now={NOW} />))).toContain('It is no longer connected.')
  })

  test('everybody reads the open question; only who may ask changes it or takes it back', () => {
    const reader = section({ ask })
    expect(textOf(reader)).toContain('Adam asked on')
    expect(textOf(reader)).toContain('of 2026 😀')
    expect(reader).not.toContain('data-knowledge-ask-start')
    expect(reader).not.toContain('data-knowledge-ask-drop')
    const admin = section({ ask, canAsk: true })
    expect(textOf(admin)).toContain('Change the question')
    expect(admin).toContain('data-knowledge-ask-drop')
    // of a person whose account is gone
    expect(textOf(render(<AskForSource orgId={id(9)} projectId={id(8)} ask={{ ...ask, askedBy: null }} canAsk={false} client={client} locale="en-GB" onAsk={none} />))).toContain('Asked on')
  })
})

describe('what projects ask for', () => {
  const choice = (over: Partial<SharedChoice> = {}): SharedChoice => ({ id: id(1), name: 'Library', kind: 'sharepoint', state: 'active', projectId: null, shared: true, connectionName: 'Group', connectionAt: 'contoso.example', ...over })
  const row = (sources: SharedChoice[]) => render(<SourceAskRow ask={{ note: '<img src=x>', askedBy: 'Adam', askedAt: AT, project: { id: id(8), key: 'SHOP', name: 'Shop' } }} orgId={id(9)} sources={sources} client={client} locale="en-GB" onShared={none} onPutAside={none} />)

  test('a source that is shared with projects can answer; one for everyone, a counted one and one that is let go can not', () => {
    expect(canAnswerWith(choice())).toBe(true)
    for (const over of [{ shared: false }, { state: 'preview' }, { state: 'disconnected' }, { state: 'removing' }, { projectId: id(3) }, { kind: 'api' }]) expect([over, canAnswerWith(choice(over))]).toEqual([over, false])
  })

  test('sources of the same name are told apart by their connection', () => {
    const html = row([choice(), choice({ id: id(2), connectionAt: 'fabrikam.example' })])
    expect(textOf(html)).toContain('Library · Read through Group (contoso.example)')
    expect(textOf(html)).toContain('Library · Read through Group (fabrikam.example)')
    expect(html).not.toContain('<img')
    expect(html).toContain('Share it with Shop')
  })

  test('without one the way to one is said, and the question can still be put aside', () => {
    const html = row([])
    expect(textOf(html)).toContain('No source is shared with chosen projects yet.')
    expect(html).not.toContain('data-knowledge-asked-share')
    expect(html).toContain('data-knowledge-asked-aside')
  })
})

describe('a file that is not shared with the project any more', () => {
  const WORDS = 'No longer shared with this project'

  test('is a row of the work item without its name, which who may change the item can unlink', () => {
    const view = (canWrite: boolean) =>
      render(createElement(ItemRestsOn, { orgSlug: 'acme', projectKey: 'NEX', item: workItem({ taskRef: null, requirementIds: [] }), spec: null, context: { ...NO_CONTEXT, context: { links: [], notShared: [{ id: id(5), createdAt: AT }], total: 1 }, canWrite }, canChange: canWrite, saving: false, open: null, onOpen: none, onDone: none, onChange: none, onAddWeb: none, onUnlink: none }))
    const html = view(true)
    expect(textOf(html)).toContain(WORDS)
    expect(html).toContain('data-item-rest-off')
    expect(textOf(view(false))).toContain(WORDS)
    expect(view(false)).not.toContain('data-item-rest-off')
  })

  test('is a mention that leads nowhere', () => {
    const mention = { target: 'knowledge', found: false, notShared: true, href: '/x', ref: id(5), title: null, status: null } as unknown as DocumentMention
    expect(chipText(mention, t as never)).toBe(WORDS)
    expect(mentionPath(mention, 'acme', 'NEX')).toBeNull()
  })

  test('is a source of a requirement without its name', () => {
    const source = hidden({ notShared: true })
    expect(nameOf(source, t as never)).toBe(WORDS)
    expect(nameOf(hidden({}), t as never)).not.toBe(WORDS)
    const html = render(createElement(SourceItem, { orgId: id(9), source, pathname: '/', onRemove: none } as unknown as SourceItemProps))
    expect(textOf(html)).toContain(WORDS)
  })
})

test('a personal space says nothing of an organisation where these words can be read', () => {
  const html = personal(<SharedSources orgId={id(9)} projectId={id(8)} shared={[{ id: id(1), name: 'P', kind: 'sharepoint', state: 'active', connectionName: null, connectionAt: null, fileCount: 1, syncedAt: null }]} ask={null} canAsk={false} client={client} onAsk={none} />)
  expect(textOf(html)).not.toMatch(/organisation|Admins/i)
})
