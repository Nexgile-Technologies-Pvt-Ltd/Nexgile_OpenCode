/**
 * DPH-1 on PostgreSQL and live documents: the requirements of a feature get their numbers by themselves, with `specs.full_depth`.
 *
 * - what somebody writes by hand gets its number, a deleted one never comes back, a move changes none; the switch off: nothing happens;
 * - two people at once, on one server and on two: two numbers; two criteria with one number: the later one gets the next;
 * - a copy on the same page, in another feature, and a requirement that was cut there and pasted here;
 * - undo and redo in the window of the person who typed; somebody types on while the number comes;
 * - what is left alone: a page from before, an approved one, a number that waits in a suggestion, one that somebody writes just now;
 * - the server stops in between: the next change repairs it, nothing is doubled.
 *
 * Run by `bun run test:platform rule-numbers` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import { FeatureRuleList } from '@nexgile/platform-client'
import { SPEC_COLLAB_FIELD, yjsAdapter } from '@nexgile/spec-editor'
import { parseFeatureRules, requirementBlocksOf } from '@nexgile/spec-model/feature-rules'
import * as Y from 'yjs'
import { writeMarkdown } from '../../../test/helpers/feature-rules.ts'
import { addMember, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { startCollab, type CollabService } from '../collab/index.ts'
import { startFeatureRules } from '../feature-rules.ts'
import { createProjectDoc } from '../project-docs.ts'
import { giveRuleNumbers, startRuleNumbers, type RuleNumbersEnv } from '../rule-numbers.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let sctx: SpecsContext
let A = ''
let owner: Person
let editor: Person
let collab: CollabService
let other: CollabService
const log = createCapturingLogger({ env: 'test', version: 'test' })
let isOn = true
/** Makes the next change of a document fail, as when the server or its database goes away. */
let fails = 0
const stops: Array<() => void> = []

async function rooms(): Promise<CollabService> {
  return startCollab({
    db: w.t.db,
    config: { ...w.deps.config.specsCollab, groupCommitMs: 10, roomUnloadMs: 60_000, materializeDebounceMs: 20, materializeMaxMs: 100, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: log.logger,
    authenticator: w.deps.authenticator,
    audit: w.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })
}

let env: RuleNumbersEnv

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'rnu')
  A = c.orgA.id
  owner = c.members.A.owner
  editor = await w.signIn(`rnu-editor-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, editor, 'editor')
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  other = await rooms()
  collab = await rooms()
  env = {
    db: w.t.db,
    logger: log.logger,
    now: () => w.clock.now,
    enabled: (orgId) => isOn && orgId === A,
    applyServerChange: (...args) => {
      if (fails > 0 && fails-- > 0) throw new Error('the server went away')
      return collab.applyServerChange(...args)
    },
  }
  stops.push(startRuleNumbers(env), startFeatureRules({ db: w.t.db, logger: log.logger, now: () => w.clock.now, enabled: () => true }))
}, 120_000)
afterEach(() => {
  isOn = true
  fails = 0
})
afterAll(async () => {
  for (const stop of stops) stop()
  await other?.close()
  await collab?.close()
  await w?.close()
}, 60_000)

// ── helpers ─────────────────────────────────────────────────────────────────

const inA = <T>(fn: (tx: OrgTx) => Promise<T>) => w.t.db.withOrg(A, fn, { userId: owner.userId })
const as = (who: Person) => ({ userId: who.userId, source: 'person' as const })
let keys = 0
const aProject = () => {
  const n = ++keys
  return inA(async (tx) => {
    const project = await createProject(tx, sctx, as(owner), { name: 'Shop', key: `N${String.fromCharCode(65 + (n % 26))}${String.fromCharCode(65 + Math.floor(n / 26))}`, description: 'DPH-1', visibility: 'private' })
    await putMember(tx, sctx, as(owner), project.id, editor.userId, 'editor')
    return project.id
  })
}
let names = 0
const aFeature = (projectId: string, markdown: string, title = 'Cancel an order') => {
  // no two pages are made at the same moment
  w.clock.now += 1_000
  return inA(async (tx) => {
    const { id } = await createProjectDoc(tx, sctx, as(owner), projectId, { kind: 'feature', name: `feature-${++names}`, title })
    await writeMarkdown(tx, id, markdown)
    return id
  })
}
const page = (...parts: string[]) => `# Cancel an order\n\n## Requirements\n${parts.map((p) => `\n${p}\n`).join('')}`
const STORY = '**User Story:** As a customer, I want to stop an order, so that I do not pay for it.'
const requirement = (heading: string, criteria: readonly string[]) => [`### ${heading}`, STORY, '#### Acceptance Criteria', criteria.map((t, i) => `${i + 1}. ${t}`).join('\n')].join('\n\n')
const CANCEL = requirement('Cancel in time', ['WHEN the order is not paid, THEN the shop SHALL cancel it.', 'WHEN it is cancelled, THEN the shop SHALL tell the customer.', 'IF it is paid, THEN the shop SHALL refuse.'])
const REASON = requirement('Give a reason', ['WHEN the customer gives a reason, THEN the shop SHALL keep it.'])

/** Somebody changes the text of a page. */
const edit = (documentId: string, change: (markdown: string) => string, { by = editor, on = collab } = {}) =>
  on.applyServerChange(A, documentId, { kind: 'api', actorUserId: by.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, change(adapter.toMarkdown(doc, kind)), kind, 'test'))
const live = (documentId: string) => collab.readLiveDocument(A, documentId, ({ doc, adapter, kind }) => adapter.toMarkdown(doc, kind)) as Promise<string>
const stored = (documentId: string) => inA(async (tx) => (await tx.named('tests.text')<{ markdown: string }>`select markdown from spec_documents where id = ${documentId}`)[0]!.markdown)
/** The page once nothing more happens to it. */
async function settled(documentId: string, quiet = 8): Promise<string> {
  let was = ''
  let same = 0
  for (let i = 0; i < 400 && same < quiet; i++) {
    await Bun.sleep(25)
    const now = await live(documentId)
    same = now === was && now === (await stored(documentId)) ? same + 1 : 0
    was = now
  }
  if (same < quiet) throw new Error(`the page never came to rest\n${was}\n--- stored\n${await stored(documentId)}\n${log.lines.slice(-12).join('\n')}`)
  return was
}
const refs = (markdown: string) => parseFeatureRules(markdown).map((r) => r.ref)
const titles = (markdown: string) => requirementBlocksOf(markdown).map((b) => `${b.ref} ${b.title}`)
const good = <T>(a: Answer, status = 200): T => {
  if (a.status !== status) throw new Error(`answered ${a.status} ${a.text.slice(0, 600)}`)
  return a.body as T
}
const rules = async (documentId: string) => FeatureRuleList.parse(good(await w.call(owner, 'GET', `/api/v1/orgs/${A}/documents/${documentId}/rules`)))

/** The page in the window of a person: they type into their own copy, which goes to the server when it is sent. */
async function aWindow(documentId: string, who = editor) {
  const doc = new Y.Doc()
  const load = async () => Y.applyUpdate(doc, (await collab.readLiveDocument(A, documentId, ({ doc: d }) => Y.encodeStateAsUpdate(d)))!, 'remote')
  await load()
  const made: Uint8Array[] = []
  doc.on('update', (u: Uint8Array, origin: unknown) => {
    if (origin !== 'remote') made.push(u)
  })
  const undo = new Y.UndoManager(doc.getXmlFragment(SPEC_COLLAB_FIELD), { trackedOrigins: new Set(['me']), captureTimeout: 0 })
  return {
    undo,
    load,
    text: () => yjsAdapter.toMarkdown(doc, 'feature'),
    write: (change: (markdown: string) => string) => yjsAdapter.applyMarkdown(doc, change(yjsAdapter.toMarkdown(doc, 'feature')), 'feature', 'me'),
    send: async (on = collab) => {
      const update = Y.mergeUpdates(made.splice(0))
      await on.applyServerChange(A, documentId, { kind: 'api', actorUserId: who.userId }, ({ doc: d }) => Y.applyUpdate(d, update))
    },
  }
}

// ── writing ─────────────────────────────────────────────────────────────────

describe('a requirement that somebody writes', () => {
  test('gets its number, and its criteria count below it; the next one gets the next', async () => {
    const id = await aFeature(await aProject(), page())
    await edit(id, () => page(CANCEL))
    const one = await settled(id)
    expect(one).toBe(page(CANCEL.replace('### ', '### REQ-CO-001: ')))
    expect(refs(one)).toEqual(['REQ-CO-001', 'AC-CO-001.1', 'AC-CO-001.2', 'AC-CO-001.3'])
    await edit(id, (md) => `${md}\n${REASON}\n`)
    expect(titles(await settled(id))).toEqual(['REQ-CO-001 Cancel in time', 'REQ-CO-002 Give a reason'])
    const list = await rules(id)
    expect(list.items.filter((r) => r.inText).map((r) => r.ref)).toEqual(['REQ-CO-001', 'AC-CO-001.1', 'AC-CO-001.2', 'AC-CO-001.3', 'REQ-CO-002', 'AC-CO-002.1'])
    expect(list.counts).toMatchObject({ requirements: 2, criteria: 4 })
  })

  test('as soon as there is a story, before any criterion', async () => {
    const id = await aFeature(await aProject(), page())
    await edit(id, () => page('### Cancel in time'))
    expect(await settled(id)).toBe(page('### Cancel in time'))
    await edit(id, () => page(`### Cancel in time\n\n${STORY}`))
    expect(titles(await settled(id))).toEqual(['REQ-CO-001 Cancel in time'])
  })

  test('the number of one that was deleted never comes back, and a move changes none', async () => {
    const id = await aFeature(await aProject(), page())
    await edit(id, () => page(CANCEL, REASON))
    await settled(id)
    await edit(id, (md) => md.replace(/### REQ-CO-002[\s\S]*$/, ''))
    await settled(id)
    await edit(id, (md) => `${md}\n${requirement('Tell the partner', ['WHEN …, THEN the shop SHALL tell the partner.'])}\n`)
    const now = await settled(id)
    expect(titles(now)).toEqual(['REQ-CO-001 Cancel in time', 'REQ-CO-003 Tell the partner'])
    const [first, second] = [now.slice(now.indexOf('### REQ-CO-001'), now.indexOf('### REQ-CO-003')).trim(), now.slice(now.indexOf('### REQ-CO-003')).trim()]
    await edit(id, () => page(second, first))
    expect(titles(await settled(id))).toEqual(['REQ-CO-003 Tell the partner', 'REQ-CO-001 Cancel in time'])
    await edit(id, () => page(first))
    expect(await settled(id)).toBe(page(first))
  })

  test('with the switch off nothing happens', async () => {
    isOn = false
    const id = await aFeature(await aProject(), page())
    await edit(id, () => page(CANCEL, CANCEL))
    expect(await settled(id)).toBe(page(CANCEL, CANCEL))
  })

  test('in German and French, in the place of the number of a change, and with a formatted title', async () => {
    const project = await aProject()
    const de = await aFeature(project, '# Storno\n')
    await edit(de, () => '# Storno\n\n## Anforderungen\n\n### Rechtzeitig stornieren\n\n**Nutzergeschichte:** Als Kunde möchte ich stornieren.\n\n#### Akzeptanzkriterien\n\n1. WENN die Bestellung offen ist, DANN MUSS der Shop sie stornieren.\n')
    expect(titles(await settled(de))).toEqual([expect.stringMatching(/^REQ-[A-Z]+-001 Rechtzeitig stornieren$/)])
    const mixed = await aFeature(project, page(), 'Pay by card')
    await edit(mixed, () => page(CANCEL.replace('### Cancel in time', '### Requirement 3: Cancel **in** `time`')))
    expect(await settled(mixed)).toContain('### REQ-PC-001: Cancel **in** `time`')
  })
})

// ── two people ──────────────────────────────────────────────────────────────

describe('two people at the same moment', () => {
  test('write one requirement each: two numbers, whichever server they are on', async () => {
    const id = await aFeature(await aProject(), page('- A rule of one line.'))
    const [ann, ben] = [await aWindow(id, owner), await aWindow(id)]
    ann.write((md) => `${md}\n${CANCEL}\n`)
    ben.write((md) => md.replace('- A rule', `${REASON}\n\n### Rules\n\n- A rule`))
    await Promise.all([ann.send(), ben.send(other)])
    const now = await settled(id)
    expect(titles(now).map((t) => t.replace(/^\S+ /, '')).sort()).toEqual(['Cancel in time', 'Give a reason'])
    expect(requirementBlocksOf(now).map((b) => b.ref).sort()).toEqual(['REQ-CO-001', 'REQ-CO-002'])
  })

  test('add a criterion to the same requirement: two numbers, no gap in the text', async () => {
    const id = await aFeature(await aProject(), page())
    await edit(id, () => page(CANCEL))
    await settled(id)
    const [ann, ben] = [await aWindow(id, owner), await aWindow(id)]
    ann.write((md) => `${md.trimEnd()}\n4. Ann: WHEN two orders are open, THEN both are shown.\n`)
    ben.write((md) => `${md.trimEnd()}\n4. Ben: WHEN no order is open, THEN the page says so.\n`)
    await Promise.all([ann.send(), ben.send()])
    const now = await settled(id)
    expect(refs(now)).toEqual(['REQ-CO-001', 'AC-CO-001.1', 'AC-CO-001.2', 'AC-CO-001.3', 'AC-CO-001.4', 'AC-CO-001.5'])
    expect(now).toMatch(/3\. IF it is paid[^\n]*\n4\. (Ann|Ben)[^\n]*\n5\. (Ann|Ben)[^\n]*\n$/)
  })

  test('one goes on typing in the heading while its number comes', async () => {
    const id = await aFeature(await aProject(), page())
    const ann = await aWindow(id)
    ann.write(() => page(CANCEL))
    await ann.send()
    ann.write((md) => md.replace('Cancel in time', 'Cancel in time, or a day later'))
    await settled(id)
    await ann.send()
    expect(titles(await settled(id))).toEqual(['REQ-CO-001 Cancel in time, or a day later'])
    await ann.load()
    expect(ann.text()).toBe(await live(id))
  })

  test('twenty changes in a row give one number', async () => {
    const id = await aFeature(await aProject(), page())
    await edit(id, () => page(CANCEL))
    await Promise.all(Array.from({ length: 20 }, (_, i) => edit(id, (md) => md.replace(/refuse\b[^\n]*/, `refuse ${i}.`), { on: i % 2 ? collab : other })))
    expect(titles(await settled(id))).toEqual(['REQ-CO-001 Cancel in time'])
    await edit(id, (md) => `${md}\n${REASON}\n`)
    expect(titles(await settled(id))).toContain('REQ-CO-002 Give a reason')
  })
})

// ── copies ──────────────────────────────────────────────────────────────────

describe('a copy', () => {
  test('on the same page gets the next number, also where it names itself', async () => {
    const id = await aFeature(await aProject(), page())
    await edit(id, () => page(CANCEL, REASON))
    const before = await settled(id)
    const first = before.slice(before.indexOf('### REQ-CO-001'), before.indexOf('### REQ-CO-002')).trim()
    await edit(id, (md) => `${md}\n${first.replace('IF it is paid', 'IF it is paid (see AC-CO-001.1)')}\n`)
    const now = await settled(id)
    expect(titles(now)).toEqual(['REQ-CO-001 Cancel in time', 'REQ-CO-002 Give a reason', 'REQ-CO-003 Cancel in time'])
    expect(now).toContain('(see AC-CO-003.1)')
    expect(now).toStartWith(before.trimEnd())
  })

  test('in another feature gets a number of that one; one that was cut there keeps its own', async () => {
    const project = await aProject()
    const from = await aFeature(project, page())
    const to = await aFeature(project, '# Refunds\n\n## Requirements\n', 'Refund an order')
    await edit(from, () => page(CANCEL, REASON))
    const text = await settled(from)
    const [first, second] = [text.slice(text.indexOf('### REQ-CO-001'), text.indexOf('### REQ-CO-002')).trim(), text.slice(text.indexOf('### REQ-CO-002')).trim()]
    await edit(to, (md) => `${md}\n${first}\n`)
    expect(titles(await settled(to))).toEqual(['REQ-CO-003 Cancel in time'])
    expect(await live(from)).toBe(text)
    await edit(from, () => page(first))
    await settled(from)
    await edit(to, (md) => `${md}\n${second}\n`)
    expect(titles(await settled(to))).toEqual(['REQ-CO-003 Cancel in time', 'REQ-CO-002 Give a reason'])
  })

  test('undo and redo after the number was given: it is there once, with the text', async () => {
    const id = await aFeature(await aProject(), page())
    const ann = await aWindow(id)
    ann.write(() => page(CANCEL))
    await ann.send()
    const written = await settled(id)
    await ann.load()
    expect(ann.text()).toBe(written)
    ann.undo.undo()
    expect(parseFeatureRules(ann.text())).toEqual([])
    await ann.send()
    expect(await settled(id)).not.toContain('REQ-CO-')
    ann.undo.redo()
    await ann.send()
    const again = await settled(id)
    await ann.load()
    expect(ann.text()).toBe(again)
    expect(titles(again)).toEqual([expect.stringMatching(/^REQ-CO-00\d Cancel in time$/)])
    expect(again.match(/REQ-CO-/g)).toHaveLength(1)
  })
})

// ── what is left alone ──────────────────────────────────────────────────────

describe('left alone', () => {
  test('a page from before, when somebody changes a word on it; what is new there gets a number', async () => {
    const id = await aFeature(await aProject(), page(CANCEL, CANCEL))
    await w.t.admin`update spec_documents set created_at = now() - interval '40 days' where id = ${id}`
    w.clock.now = Date.now()
    await rules(id)
    await edit(id, (md) => md.replace('IF it is paid', 'IF it is paid already'))
    expect(titles(await settled(id))).toEqual(['null Cancel in time', 'null Cancel in time'])
    await edit(id, (md) => `${md}\n${REASON}\n`)
    expect(titles(await settled(id))).toEqual(['null Cancel in time', 'null Cancel in time', 'REQ-CO-001 Give a reason'])
  })

  test('an approved page', async () => {
    const id = await aFeature(await aProject(), page(CANCEL))
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${id}`
    expect(await giveRuleNumbers(env, A, id)).toBe(0)
    expect(await stored(id)).toBe(page(CANCEL))
  })

  test('a number that somebody writes just now, and a page of another organisation', async () => {
    const id = await aFeature(await aProject(), page())
    const half = page(CANCEL.replace('### ', '### REQ-CO- '))
    await edit(id, () => half)
    expect(await settled(id)).toBe(half)
    expect(await giveRuleNumbers(env, c.orgB.id, id)).toBe(0)
  })

  test('a number that waits in a suggestion', async () => {
    isOn = false
    const id = await aFeature(await aProject(), page(CANCEL))
    good(await w.call(owner, 'POST', `/api/v1/orgs/${A}/documents/${id}/rule-ids`))
    isOn = true
    // somebody types a word, and the suggestion stays where it is
    await collab.applyServerChange(A, id, { kind: 'api', actorUserId: editor.userId }, ({ doc, adapter, kind }) =>
      adapter.edit(
        doc,
        kind,
        (tr) => {
          let end = 0
          tr.doc.descendants((node, pos) => void (node.textContent.endsWith('SHALL refuse.') && node.isTextblock && (end = pos + node.nodeSize - 2)))
          tr.insertText(' and say why', end)
        },
        'test',
      ),
    )
    const now = await settled(id)
    expect(now).toContain('SHALL refuse and say why.')
    expect(titles(now)).toEqual(['null Cancel in time'])
  })
})

// ── when something fails ────────────────────────────────────────────────────

test('the server stops before the number is written: the next change gives it, once', async () => {
  const id = await aFeature(await aProject(), page())
  fails = 1
  await edit(id, () => page(CANCEL))
  expect(titles(await settled(id))).toEqual(['null Cancel in time'])
  expect(fails).toBe(0)
  await edit(id, (md) => md.replace('refuse', 'refuse and say why'))
  expect(titles(await settled(id))).toEqual(['REQ-CO-001 Cancel in time'])
})

test('60 requirements that arrive at once, with 600 criteria', async () => {
  const id = await aFeature(await aProject(), page())
  const many = page(...Array.from({ length: 60 }, (_, i) => requirement(`Title ${i}`, Array.from({ length: 10 }, (_, k) => `WHEN case ${i}.${k} happens, THEN the shop SHALL answer.`))))
  await edit(id, () => many)
  const now = await settled(id, 60)
  expect(requirementBlocksOf(now).map((b) => b.ref)).toEqual(Array.from({ length: 60 }, (_, i) => `REQ-CO-${String(i + 1).padStart(3, '0')}`))
  const started = performance.now()
  expect(await giveRuleNumbers(env, A, id)).toBe(0)
  expect(performance.now() - started).toBeLessThan(1_000)
})
