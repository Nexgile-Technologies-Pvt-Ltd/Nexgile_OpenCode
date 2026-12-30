/**
 * QAL-2 against PostgreSQL: whoever asks what is so today hears of the code, not only of the text. A tester asked the agent on the page of a rule
 * whether a contract ends after 60 days today; it answered from the rule, while the project knew that the code does so after 45.
 *
 * - `read_spec_document` says it after the text, `search_specs` and the search of the web app at the hit whose words are that rule, and at no other.
 * - From the moment a check found it until both say the same; what was decided and which item changes it stands with it.
 * - Not on a page behind the first. What a guest and somebody with a part of the project hears is in differences-areas.integration.ts.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SpecsSearchPage } from '@nexgile/platform-client'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { answerTo, textOf } from '../../../test/helpers/ask-agent.ts'
import { ensureInternalAgentClient } from '../../modules/oauth/internal-agent.ts'
import { createProjectDoc } from '../../specs/project-docs.ts'
import { indexDocument } from '../../specs/search/indexer.ts'
import { useShownSourcesSwitch } from '../../specs/source-changes/switch.ts'
import { A, actor, app, byPullRequest, CODE, code, decide, nextTest, on, one, org, P, push, record, scene, sctx, startWorld, stopWorld, w, write, type Scene } from './differences-world.ts'

setDefaultTimeout(60_000)
beforeAll(async () => {
  await startWorld('dfa')
  await ensureInternalAgentClient(w.t.db)
}, 120_000)
afterAll(() => stopWorld(), 60_000)
beforeEach(async () => {
  await nextTest()
  // the world makes a second app with differences off, and the last one made says what is shown
  useShownSourcesSwitch(() => ({ sources: true, code: true, frames: true, configRows: true, measurements: true, shared: true, differences: on.differences }))
})

const RULES = `# Baskets

## Requirements

- REQ-BAS-001 The shop shall keep a saved basket of a customer for 90 days.
- REQ-BAS-002 The shop shall show a saved basket on every device of its customer.
`
async function feature(s: Scene): Promise<string> {
  const { id } = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, actor(), s.projectId, { kind: 'feature', name: 'baskets', title: 'Baskets' } as never), { userId: P.owner.userId })
  await write(id, RULES)
  await w.t.db.withOrg(A, (tx) => indexDocument(tx, id))
  return id
}
const found = (s: Scene, documentId: string) => record(s, byPullRequest(s), { question: 'How long is a basket kept?', passages: [{ documentId, anchor: 'REQ-BAS-001', value: '90 days' }], code: [code(s)] })
const read = async (s: Scene, document: string, more: Record<string, unknown> = {}, who = P.viewer) => {
  const r = await (await answerTo(w, app, { orgId: A, projectId: s.projectId, userId: who.userId })).call('read_spec_document', { document, ...more })
  expect(r.isError ?? false).toBe(false)
  return { text: textOf(r), note: SPECS_MCP_TOOLS.read_spec_document.output.parse(r.structuredContent).codeToday ?? null }
}
const search = async (s: Scene, q: string, who = P.viewer) => SpecsSearchPage.parse((await app.call(who, 'GET', `${org()}/specs-search?${new URLSearchParams({ q, projectId: s.projectId })}`)).body).items.filter((i) => i.documentKind === 'feature')

describe('what an agent hears of the code of today', () => {
  test('with the text of a document: nothing, what a check found, what was decided and what changes it, and nothing again', async () => {
    const s = await scene()
    const id = await feature(s)
    expect(await read(s, id)).toMatchObject({ note: null, text: expect.not.stringContaining('The code of today') })
    await found(s, id)
    const open = await read(s, id)
    expect(open.note).toEqual({ places: [{ place: 'REQ-BAS-001', says: ['The code does something else today: “60 days”. Nobody has decided yet which of the two is right (difference 1 on the page “Code and documents”).'] }], total: 1 })
    expect(open.text).toContain('<untrusted_code_today place="REQ-BAS-001">The code does something else today: “60 days”.')
    expect(open.text).toContain('answer first with what the code does')

    expect((await decide(s, P.editor, { answer: 'code_wrong', reason: 'Ninety days were agreed.' })).status).toBe(200)
    const { item } = await one(s)
    expect((await read(s, id)).note!.places[0]!.says).toEqual([`The code does something else today: “60 days”. A person decided that the code is wrong (difference 1 on the page “Code and documents”). It is to be changed with ${item!.key}.`])
    // the first page has it, as every other note
    expect((await read(s, id, { offset: 5 })).note).toBeNull()
    // repaired
    await push(s, { [s.file]: CODE(90) })
    expect((await read(s, id)).note).toBeNull()
  })

  test('at a hit of the search: the one whose words are that rule', async () => {
    const s = await scene()
    const id = await feature(s)
    expect((await search(s, 'basket 90 days')).map((h) => h.codeToday ?? null)).toEqual([null])
    await found(s, id)
    const [hit] = await search(s, 'basket 90 days')
    expect(hit!.codeToday).toEqual([{ place: 'REQ-BAS-001', known: [expect.objectContaining({ why: 'undecided', does: '60 days', differences: [1] })] }])
    const agent = await answerTo(w, app, { orgId: A, projectId: s.projectId, userId: P.viewer.userId })
    const said = await agent.call('search_specs', { query: 'basket 90 days' })
    expect(textOf(said)).toContain('  - REQ-BAS-001 is not what the code does today: The code does something else today: “60 days”.')
    on.differences = false
    expect((await search(s, 'basket 90 days')).map((h) => h.codeToday ?? null)).toEqual([null])
    on.differences = true
  })
})
