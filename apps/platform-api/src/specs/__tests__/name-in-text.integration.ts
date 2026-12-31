/**
 * WLK-6: with another name of a page its first line follows (name-in-text.ts), through HTTP on PostgreSQL with the co-editing service:
 *
 * - a feature that is renamed, and the design that is named after it (by an agent's card: agent-chat/__tests__/chat.integration.ts);
 * - a first line that says something else, a heading further down with the same words, an approved design and a skill stay as they are;
 * - with `specs.full_depth` off nothing of the text changes.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { applyServerChange, readLiveDocument, startCollab, type CollabService } from '../collab/index.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember } from '../store.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let collab: CollabService
let A = ''
let projectId = ''
const P = {} as Record<'owner' | 'editor', Person>
const org = () => `/api/v1/orgs/${A}`

const depth = async (isOn: boolean) => {
  await changeFlag(w.t.db, 'specs.full_depth', () => ({ enabled: true, percent: 100, ...(isOn ? {} : { denyOrgs: [A] }) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'WLK-6' })
  await w.deps.flags.refresh()
}

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'nit')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = await w.signIn(`nit-editor-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.editor, 'editor')
  collab = await startCollab({
    db: w.t.db, config: { ...w.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now, webSockets: new WebSocketRouteRegistry(), flags: w.deps.flags,
  })
  const sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const owner = { userId: P.owner.userId, source: 'person' as const }
  projectId = await w.t.db.withOrg(
    A,
    async (tx) => {
      const { id } = await createProject(tx, sctx, owner, { name: 'Tool hire', key: 'NIT', visibility: 'private' })
      await putMember(tx, sctx, owner, id, P.editor.userId, 'editor')
      return id
    },
    { userId: owner.userId },
  )
}, 120_000)

afterAll(async () => {
  await collab?.close()
  await w?.close()
})

// Creates are 30 an hour for each person: every test starts in a new hour
beforeEach(async () => {
  w.clock.now += 3_601_000
  await depth(true)
})

const create = async (body: Record<string, unknown>) => {
  const made = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/documents`, body)
  expect(made.status).toBe(201)
  return made.body.id as string
}
const rename = async (id: string, title: string, more: Record<string, unknown> = {}) => {
  const out = await w.call(P.editor, 'PATCH', `${org()}/documents/${id}`, { title, ...more })
  expect({ status: out.status, title: out.body.title }).toEqual({ status: 200, title })
}
/** The text of now, as somebody who opens the page reads it. */
const textOf = async (id: string) => (await readLiveDocument(A, id, ({ doc, adapter, kind }) => adapter.toMarkdown(doc, kind)))!
const headings = async (id: string) => [...(await textOf(id)).matchAll(/^#+ .*$/gm)].map((m) => m[0])
const write = (id: string, change: (markdown: string) => string) =>
  applyServerChange(A, id, { kind: 'api', actorUserId: P.editor.userId, ref: 'test' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, change(adapter.toMarkdown(doc, kind)), kind, 'api'))

describe('a page with another name', () => {
  test('the first line of a feature says the new name, and nothing else of the page changes; so does its copy as a file', async () => {
    const id = await create({ kind: 'feature', name: 'reserve-a-tool', title: 'Reserve a tool' })
    const before = await textOf(id)
    expect(before).toStartWith('# Reserve a tool\n')
    await rename(id, 'Reserve *tools*')
    const after = await textOf(id)
    expect(after.split('\n').slice(1)).toEqual(before.split('\n').slice(1))
    expect(after.split('\n')[0]!.replaceAll('\\', '')).toBe('# Reserve *tools*')
    // and once more, with spaces, from the words of now
    await rename(id, 'Reserve   tools')
    expect((await headings(id))[0]).toBe('# Reserve tools')
    await rename(id, 'Hire tools 🔧 貸出')
    expect((await headings(id))[0]).toBe('# Hire tools 🔧 貸出')
    for (let i = 0; i < 100; i++) {
      const [row] = await w.t.admin`select markdown from spec_documents where id = ${id}`
      if (row.markdown.startsWith('# Hire tools 🔧 貸出\n')) return
      await Bun.sleep(50)
    }
    throw new Error('the copy of the page did not follow')
  })

  test('another address alone, or the name that it has, changes no text', async () => {
    const id = await create({ kind: 'feature', name: 'look', title: 'Look at the tools' })
    const before = await textOf(id)
    await rename(id, 'Look at the tools', { name: 'look-at-tools' })
    expect(await textOf(id)).toBe(before)
  })

  test('a first line that somebody wrote stays, and so does a heading further down that has the words of the name', async () => {
    const own = await create({ kind: 'feature', name: 'own', title: 'Cancel' })
    await write(own, (text) => `${text.replace('# Cancel', '# How a customer cancels')}\n\n## Cancel\n\nWhat it is.\n`)
    await rename(own, 'Give back')
    expect((await headings(own)).filter((h) => /cancel/i.test(h))).toEqual(['# How a customer cancels', '## Cancel'])
    // a page that begins with words has no first line that is its name
    const words = await create({ kind: 'feature', name: 'words', title: 'Pay' })
    await write(words, () => 'Everything about money.\n\n# Pay\n\nWhat it is.\n')
    await rename(words, 'Pay the deposit')
    expect(await headings(words)).toEqual(['# Pay'])
    // two with the same words: only the first line is the name
    const twice = await create({ kind: 'feature', name: 'twice', title: 'Return' })
    await write(twice, () => '# Return\n\nIn the shop.\n\n## Return\n\nBy post.\n')
    await rename(twice, 'Bring back')
    expect(await headings(twice)).toEqual(['# Bring back', '## Return'])
  })

  test('the design that is named after its feature follows; a design with a name of its own does not', async () => {
    const id = await create({ kind: 'feature', name: 'deposit', title: 'Deposit' })
    const design = await create({ kind: 'system_design', name: 'design-of-deposit', title: 'Deposit', scope: 'feature', featureId: id })
    await write(design, () => '# Deposit\n\n## Overview\n\nHow it works inside.\n')
    await rename(id, 'Pay the deposit')
    expect(await headings(design)).toEqual(['# Pay the deposit', '## Overview'])
    await rename(design, 'The money box')
    expect((await headings(design))[0]).toBe('# The money box')
    await rename(id, 'Deposits')
    expect((await headings(design))[0]).toBe('# The money box')
    expect((await headings(id))[0]).toBe('# Deposits')
  })

  test('an approved design keeps its text when its feature has another name, and a skill has a text of its own', async () => {
    const id = await create({ kind: 'feature', name: 'fine', title: 'Fine' })
    const design = await create({ kind: 'system_design', name: 'design-of-fine', title: 'Fine', scope: 'feature', featureId: id })
    await write(design, () => '# Fine\n\nHow it works inside.\n')
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${design}`
    await rename(id, 'Fines')
    expect([(await headings(id))[0], (await headings(design))[0]]).toEqual(['# Fines', '# Fine'])
    const skill = await create({ kind: 'skill', name: 'count-days', title: 'Count days' })
    const text = await textOf(skill)
    await rename(skill, 'Count the days')
    expect(await textOf(skill)).toBe(text)
  })

  test('with specs.full_depth off the name changes alone, as before', async () => {
    const id = await create({ kind: 'feature', name: 'before', title: 'Before' })
    await depth(false)
    await rename(id, 'After')
    expect((await headings(id))[0]).toBe('# Before')
  })
})
