/**
 * SRC-6 (#908): who can read the files that a connection copies. What can be chosen, what is still missing and what is
 * sent, the words in the row of a source and at a file, why somebody sees none, the files that nobody can read, and the
 * numbers a person who may not read all of them is not told. The dialogs in a browser (focus, keyboard, saving, axe) are
 * tested by `apps/web/e2e/specs/specs-knowledge-readers.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { KNOWLEDGE_READER_STANDS, KNOWLEDGE_READERS_MAX_PEOPLE, KNOWLEDGE_READERS_RULES, KnowledgeReadersBody, PlatformApiError, type KnowledgeSource } from '@nexgile/platform-client'
import { personalSpaceI18n } from '../../../shell/space-wording'
import { en, i18n, render, textOf } from '../../__tests__/fixtures'
import { FileReadersLine } from '../FileReaders'
import { KnowledgeSourceRow, type KnowledgeSourceRowProps } from '../KnowledgeSourceRow'
import { closedKey, closedTodo, fileReaders, isFull, NEW_READERS, readersBody, readersFault, readersOfBoth, readersProblem, rowReaders, standKey, systemOf, tellsReaders, withoutSourceRule, type ReadersDraft } from '../readers-model'
import { ReadersChoice, type ReadersChoiceProps } from '../ReadersChoice'
import type { ConnectedSource } from '../sources-model'

const NOW = Date.parse('2026-12-22T14:00:00')
const SCRIPT = '<script>alert(1)</script>'
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const client = { call: (async () => { throw new Error('not asked') }) as never }
const none = () => undefined
const refused = (status: number, code: string, details?: unknown) => new PlatformApiError({ status, code: code as never, message: 'said by the server', requestId: 'r', ...(details === undefined ? {} : { details }) } as never)

describe('what an Admin chooses', () => {
  const people: ReadersDraft = { rule: 'people', people: [id(1), id(2)], sure: false }

  test('a new source starts with the people of the source, and nothing is missing', () => {
    expect(NEW_READERS.rule).toBe('source')
    expect(readersFault(NEW_READERS)).toBeNull()
    expect(readersBody(NEW_READERS)).toEqual({ rule: 'source' })
  })

  test('chosen people need a person, and everyone needs a second yes', () => {
    expect(readersFault({ ...people, people: [] })?.at).toBe('people')
    expect(readersFault(people)).toBeNull()
    expect(readersFault({ rule: 'everyone', people: [], sure: false })?.at).toBe('sure')
    expect(readersFault({ rule: 'everyone', people: [], sure: true })).toBeNull()
  })

  test('what is sent is what the API takes, and nothing of the other answers', () => {
    expect(readersBody(people)).toEqual({ rule: 'people', people: [id(1), id(2)] })
    expect(readersBody({ ...people, rule: 'source' })).toEqual({ rule: 'source' })
    expect(readersBody({ ...people, rule: 'everyone', sure: true })).toEqual({ rule: 'everyone', confirmed: true })
    for (const rule of KNOWLEDGE_READERS_RULES) expect(KnowledgeReadersBody.safeParse(readersBody({ ...people, rule, sure: true })).success).toBe(true)
  })

  test('the list ends where the API ends it', () => {
    const many = Array.from({ length: KNOWLEDGE_READERS_MAX_PEOPLE }, (_, n) => id(n))
    expect(isFull(many)).toBe(true)
    expect(isFull(many.slice(1))).toBe(false)
    expect(KnowledgeReadersBody.safeParse({ rule: 'people', people: many }).success).toBe(true)
    expect(KnowledgeReadersBody.safeParse({ rule: 'people', people: [...many, id(999_999)] }).success).toBe(false)
  })

  const choice = (draft: Partial<ReadersDraft>, props: Partial<ReadersChoiceProps> = {}) => <ReadersChoice draft={{ ...NEW_READERS, ...draft }} orgId={id(9)} projectId={id(8)} system="SharePoint" client={client} busy={false} asked={false} onChange={none} {...props} />
  const offered = (html: string) => [...html.matchAll(/data-choice="readers:([a-z]+)"/g)].map((m) => m[1])

  test('three answers, the people of the source first; two once the connection is gone', () => {
    const html = render(choice({}))
    expect(offered(html)).toEqual(['source', 'people', 'everyone'])
    expect(html).toMatch(/checked=""[^>]*data-choice="readers:source"|data-choice="readers:source"[^>]*checked=""/)
    expect(textOf(html)).toContain('The same people as in SharePoint')
    expect(offered(render(choice({ rule: 'people' }, { withoutSource: true })))).toEqual(['people', 'everyone'])
  })

  test('who is picked is on the list at once: no second button, with which a person left in the field got lost on Save', () => {
    const html = render(choice({ rule: 'people', people: [id(1)] }))
    expect(html).toContain('data-person-input')
    expect(html).not.toContain('data-person-add')
  })

  test('SRC-12: Notion tells nobody who may open a page: that is said, "the same people" is no answer, and a person has to choose', () => {
    expect(['notion', 'slack', 'teams', 'sharepoint', 'google_drive', 'confluence_cloud', 'confluence_datacenter', 'relay', 'script', 'constructor'].filter((kind) => !tellsReaders(kind))).toEqual(['notion'])
    const draft = withoutSourceRule(NEW_READERS, false)
    expect([draft.rule, readersFault(draft)?.at]).toEqual(['people', 'people'])
    // a personal space has nobody to choose
    expect(readersFault(withoutSourceRule(NEW_READERS, true))?.at).toBe('sure')
    // an answer that was given stays
    expect(withoutSourceRule({ ...people, rule: 'everyone', sure: true }, false)).toEqual({ ...people, rule: 'everyone', sure: true })
    const html = render(choice(draft, { notTold: true, system: 'Notion' }))
    expect(offered(html)).toEqual(['people', 'everyone'])
    expect(textOf(html)).toContain("Notion does not tell who can open a page there, so its permissions can't be copied. Say who can read the copies here.")
    expect(render(choice({}))).not.toContain('data-readers-not-told')
    expect(en(readersProblem(refused(409, 'conflict', { reason: 'readers_not_told' })).key)).toContain('Choose another one.')
  })

  test('everyone is of the project or of the organisation, with a warning and a box to tick', () => {
    const project = textOf(render(choice({ rule: 'everyone' })))
    expect(project).toContain('Everyone who can open this project can then find and read every file of this source')
    const org = render(choice({ rule: 'everyone' }, { projectId: null }))
    expect(textOf(org)).toContain('Everyone in the organisation can then find and read every file of this source')
    expect(org).toContain('data-readers-sure=""')
    expect(render(choice({}))).not.toContain('data-readers-sure')
  })

  test('what is missing is said only after the person tried to go on', () => {
    expect(render(choice({ rule: 'everyone' }))).not.toContain('data-readers-fault')
    const sure = render(choice({ rule: 'everyone' }, { asked: true }))
    expect(sure).toContain('data-readers-fault="sure"')
    expect(sure).toContain('aria-invalid="true"')
    expect(render(choice({ rule: 'everyone', sure: true }, { asked: true }))).not.toContain('data-readers-fault')
    expect(render(choice({ rule: 'people' }, { asked: true }))).toContain('data-readers-fault="people"')
  })

  test('the name of a place is text', () => {
    expect(render(choice({ rule: 'everyone' }, { system: SCRIPT }))).not.toContain('<script>')
  })

  test('a personal space is not an organisation', () => {
    const html = render(<I18nextProvider i18n={personalSpaceI18n(i18n)}>{choice({ rule: 'everyone' }, { projectId: null })}</I18nextProvider>)
    expect(textOf(html)).not.toMatch(/organisation|Everyone in/i)
    expect(textOf(html)).toContain('You and the agent can then read every file')
  })
})

function source(readers: KnowledgeSource['readers'], overrides: Partial<ConnectedSource> = {}): ConnectedSource {
  return {
    id: id(1), projectId: id(8), shared: false, sharedWith: null, kind: 'sharepoint', name: 'Team site', state: 'active', fileCount: 3, withdrawnCount: 0, lastFullRunAt: null, createdBy: null, connectionName: 'SharePoint', connectionAt: null, deleteAfterDays: null, originals: 'copied', size: null, filterable: true, readers,
    createdAt: new Date(NOW).toISOString(), updatedAt: new Date(NOW).toISOString(),
    sync: { everyMinutes: 60, nextAt: null, syncedAt: new Date(NOW).toISOString(), waitUntil: null, failedRuns: 0, notCopied: null, withdrawal: null, run: { id: id(2), kind: 'full', state: 'done', startedAt: new Date(NOW).toISOString(), finishedAt: new Date(NOW).toISOString(), errorCode: null, counts: null, bytes: null } },
    ...overrides,
  }
}
const row = (s: ConnectedSource, overrides: Partial<KnowledgeSourceRowProps> = {}) =>
  render(
    <KnowledgeSourceRow source={s} now={NOW} locale="en-GB" canManage canDecide canConnect={false} orgId={id(9)} client={client} busy={false} problem={null} confirming={false} notCopied={null} onSync={none} onEvery={none} onAskWithdraw={none} onCancelWithdraw={none} onAnswer={none} onToggleNotCopied={none} onMoreNotCopied={none} onReadNotCopied={none} onRetry={none} onRemove={none} onChange={none} onReview={none} onReaders={none} {...overrides} />,
  )

describe('the row of a source', () => {
  test('SRC-9: says since when nobody could check who may read its files, and nothing while somebody can', () => {
    const readers = { rule: 'source', people: null, you: 'known', all: null } as const
    expect(textOf(row(source({ ...readers, notCheckedSince: '2026-12-20T09:30:00.000Z' })))).toContain('Not checked since Dec 20, 2026: the source does not let us in any more.')
    expect(row(source(readers))).not.toContain('data-knowledge-not-checked-since')
  })

  test('says who reads its files', () => {
    expect(textOf(row(source({ rule: 'source', people: null, you: 'known', all: null })))).toContain('Read by the same people as in SharePoint.')
    expect(textOf(row(source({ rule: 'people', people: 1, you: 'known', all: null })))).toContain('Read by 1 person who was chosen.')
    expect(textOf(row(source({ rule: 'people', people: 500, you: 'known', all: null })))).toContain('Read by 500 people who were chosen.')
    expect(textOf(row(source({ rule: 'everyone', people: null, you: 'known', all: null })))).toContain('Read by everyone who can open this project.')
    expect(textOf(row(source({ rule: 'everyone', people: null, you: 'known', all: null }, { projectId: null })))).toContain('Read by everyone in the organisation.')
    expect(rowReaders({ readers: null, projectId: null, shared: false })).toBeNull()
  })

  test('tells a person who can read none of them why, each reason in its own words', () => {
    const words = KNOWLEDGE_READER_STANDS.filter((s) => s !== 'known').map((you) => textOf(row(source({ rule: 'source', people: null, you, all: null }))).split('Read by the same people as in SharePoint.')[1]!)
    expect(new Set(words).size).toBe(KNOWLEDGE_READER_STANDS.length - 1)
    for (const said of words) expect(said).toMatch(/you don't see its files/i)
    expect([standKey('known', false), standKey('known', true)]).toEqual([null, null])
    // who can change the list is not sent to somebody else
    const named = source({ rule: 'people', people: 2, you: 'not_chosen', all: null })
    expect(textOf(row(named))).toContain('An Owner or Admin of the organisation can add you.')
    expect(textOf(row(named, { canConnect: true }))).toContain('Change this to add yourself.')
    expect(textOf(row(named, { canConnect: true }))).not.toContain('Admin of the organisation')
    expect(row(source({ rule: 'source', people: null, you: 'known', all: null }))).not.toContain('data-knowledge-readers-you')
  })

  test('SRC-2: after the connection is gone nobody reads what the source let people read, and the row says so instead of a reason of theirs', () => {
    const gone = (you: (typeof KNOWLEDGE_READER_STANDS)[number], rule: 'source' | 'people' = 'source') => source({ rule, people: rule === 'people' ? 2 : null, you, all: null }, { state: 'disconnected' })
    for (const you of ['known', 'no_match', 'not_read_yet'] as const) {
      const words = textOf(row(gone(you)))
      expect(words).toContain("Nobody sees its files now: SharePoint can't be asked any more who may open them. An Owner or Admin of the organisation can choose who reads them.")
      expect(words).not.toContain('with your email address')
    }
    expect(textOf(row(gone('no_match'), { canConnect: true }))).toContain('Change this to choose who reads them.')
    // people who were chosen read on
    expect(row(gone('known', 'people'))).not.toContain('data-knowledge-readers-you')
  })

  test('only people who manage connections change it, and see how many files nobody can read', () => {
    const readers = { rule: 'source' as const, people: null, you: 'not_read_yet' as const, all: { files: 1204, closed: 7 } }
    const admin = row(source(readers), { canConnect: true })
    expect(admin).toContain('data-knowledge-readers-change')
    expect(textOf(admin)).toContain('1,204 files')
    expect(textOf(admin)).toContain('Nobody can read 7 files here.')
    const editor = row(source({ ...readers, all: null }))
    expect(editor).not.toContain('data-knowledge-readers-change')
    expect(editor).not.toContain('data-knowledge-closed')
    expect(textOf(editor)).toContain('3 files')
    expect(row(source({ ...readers, all: { files: 5, closed: 0 } }), { canConnect: true })).not.toContain('data-knowledge-closed')
    // while its copies are being deleted there is nothing to choose
    expect(row(source(readers, { state: 'removing' }), { canConnect: true })).not.toContain('data-knowledge-readers-change')
  })

  test('who may not read all the files is told no numbers of the sync, and no "nothing had changed" either', () => {
    const readers = { rule: 'source' as const, people: null, you: 'known' as const, all: null }
    const done = row(source(readers))
    expect(done).not.toContain('data-knowledge-connected-did')
    expect(done).not.toContain('data-knowledge-not-copied-count')
    const s = source(readers)
    const busy = row({ ...s, sync: { ...s.sync, run: { ...s.sync.run!, state: 'copying', finishedAt: null } } })
    expect(textOf(busy)).toContain('Copying…')
    expect(busy).not.toContain('<progress')
  })

  test('a kind of place this page does not know is called by its name', () => {
    expect(systemOf('sharepoint')).toBe('SharePoint')
    expect(systemOf('google_drive')).toBe('Google Drive')
    expect(systemOf('notion')).toBe('Notion')
    expect(systemOf('slack')).toBe('Slack')
    expect(systemOf('teams')).toBe('Microsoft Teams')
    expect(systemOf('confluence_datacenter')).toBe('Confluence')
    expect(systemOf('constructor')).toBeNull()
    expect(textOf(row(source({ rule: 'source', people: null, you: 'known', all: null }, { kind: 'new_place', name: SCRIPT })))).toContain(`as in ${SCRIPT}.`)
  })
})

describe('a file', () => {
  test('says how many people read it, as in its place', () => {
    const words = (readers: Parameters<typeof fileReaders>[0], projectId: string | null = id(8)) => {
      const w = fileReaders(readers, projectId)
      return en(w.key, { system: 'SharePoint', count: w.count, number: String(w.count) })
    }
    expect(words({ rule: 'source', people: 5, shared: false })).toBe('5 people here, as in SharePoint.')
    expect(words({ rule: 'source', people: 1, shared: false })).toBe('1 person here, as in SharePoint.')
    expect(words({ rule: 'people', people: 2, shared: false })).toBe('2 people who were chosen for this source.')
    expect(words({ rule: 'everyone', people: null, shared: false })).toBe('Everyone who can open this project.')
    expect(words({ rule: 'everyone', people: null, shared: false }, null)).toBe('Everyone in the organisation.')
  })

  test('that a person or a script added has nothing to say', () => {
    const line = (kind: string | null) => render(<FileReadersLine file={{ id: id(3), name: SCRIPT, projectId: null, source: kind === null ? null : { id: id(1), name: 'x', kind, externalId: 'e', url: null, state: 'current', deletesAt: null, connectionName: null, connectionAt: null, disconnected: false, version: null, modifiedAt: null, modifiedBy: null } }} load={async () => null} />)
    expect(line(null)).toBe('')
    expect(line('api')).toBe('')
    expect(line('sharepoint')).toContain('aria-expanded="false"')
    expect(line('sharepoint')).not.toContain('<script>')
  })
})

describe('refusals', () => {
  test('each in words, and an unknown one as the page says it anywhere', () => {
    expect(readersProblem(refused(400, 'validation_failed', [{ path: 'body.people.3', message: 'is not a member of this organisation' }])).key).toBe('specs.knowledge.readers.errors.notMember')
    expect(readersProblem(refused(400, 'validation_failed', [{ path: 'body.readers.people.0', message: 'is not a member of this organisation' }])).key).toBe('specs.knowledge.readers.errors.notMember')
    expect(readersProblem(refused(400, 'validation_failed', [{ path: 'body.name', message: 'too long' }])).key).not.toBe('specs.knowledge.readers.errors.notMember')
    expect(readersProblem(refused(409, 'conflict', { reason: 'source_removed' })).key).toBe('specs.knowledge.readers.errors.beingRemoved')
    expect(readersProblem(refused(409, 'conflict', { reason: 'source_disconnected' })).key).toBe('specs.knowledge.readers.errors.disconnected')
    expect(readersProblem(refused(404, 'not_found')).gone).toBe(true)
    expect(readersProblem(refused(403, 'forbidden')).key).toBeTruthy()
  })

  test('why nobody reads a file: each reason of the server has its sentence and what to do; an unknown one reads as general ones', () => {
    // the reasons as the server's code has them: one that is added there alone fails here
    const source = (path: string) => readFileSync(resolve(import.meta.dir, '../../../../../..', path), 'utf8')
    const server = (path: string) => source(`apps/platform-api/src/knowledge/${path}`)
    const [, list] = /CLOSED_REASONS = \[([\s\S]*?)\] as const/.exec(source('packages/document-systems/src/readers.ts'))!
    const named = [list!.replace(/\/\/.*/g, ''), ...[...(server('readers/store.ts') + server('readers/closed.ts')).matchAll(/^export const (?:NOT_READ_YET|SOURCE_GONE|CHECK_FAILED|ACCESS_ENDED|NOBODY_HERE|NOBODY_CHOSEN) = ('[a-z_]+')$/gm)].map((m) => m[1]!)]
    const reasons = [...named.join(' ').matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!)
    expect(reasons).toHaveLength(17)
    const sentences = reasons.map((reason) => en(closedKey(reason)))
    expect(new Set(sentences).size).toBe(17)
    for (const reason of reasons) {
      expect([reason, closedKey(reason)]).not.toEqual([reason, 'specs.knowledge.readers.closed.other'])
      expect(en(closedKey(reason))).toMatch(/^[A-Z].{20,}\.$/)
      const todo = closedTodo(reason, 'sharepoint')
      expect(en(todo.key, { right: todo.right })).toMatch(/^[A-Z][^{}]{15,}\.$/)
    }
    expect([closedKey('something_new'), closedKey('constructor')]).toEqual(['specs.knowledge.readers.closed.other', 'specs.knowledge.readers.closed.other'])
    expect(closedTodo('constructor', 'constructor').key).toBe('specs.knowledge.readers.closed.todo.choose')
  })

  test('the right that is missing is the one of the system; where there is none, somebody chooses the readers', () => {
    const words = (kind: string) => { const todo = closedTodo('company_unread', kind); return en(todo.key, { right: todo.right }) }
    expect(words('sharepoint')).toBe('Give the connection the right User.Read.All and press Check now, or choose who can read the files of this source.')
    expect(words('confluence_cloud')).toContain('the right read:content-details:confluence and press')
    expect(words('confluence_datacenter')).toBe('Choose who can read the files of this source.')
  })
})

describe('who reads a source, changed by somebody else meanwhile (#1148)', () => {
  test('nobody drops out, and "everyone" is asked again', () => {
    const before = { rule: 'people' as const, people: ['ann'] }
    const now = { rule: 'people' as const, people: ['ann', 'ben'] }
    expect(readersOfBoth({ rule: 'people', people: ['ann', 'cat'], sure: false }, before, now)).toEqual({ rule: 'people', people: ['ann', 'ben', 'cat'], sure: false })
    expect(readersOfBoth({ rule: 'everyone', people: ['ann'], sure: true }, before, now)).toEqual({ rule: 'everyone', people: ['ann', 'ben'], sure: false })
    // changed by the other one alone: theirs
    expect(readersOfBoth({ rule: 'people', people: ['ann'], sure: false }, before, { rule: 'source', people: [] })).toEqual({ rule: 'source', people: [], sure: false })
  })
})
