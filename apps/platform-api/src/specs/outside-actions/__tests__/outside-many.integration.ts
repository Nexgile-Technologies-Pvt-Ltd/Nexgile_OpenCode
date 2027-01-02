/**
 * ACT-7 on PostgreSQL: a shop with more tickets, pages and messages than the agent can be given the text of.
 *
 * What the material speaks of is among those that it gets, however long ago it changed; and of a run it hears the last comments, and that there were more.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { manyLike } from '../../../../test/helpers/many-rows.ts'
import { A, agent, answer, clearOutside, closeOutside, look, message, openOutside, P, project, shop, w } from './outside-world.ts'

setDefaultTimeout(120_000)
beforeAll(() => openOutside('oamany'), 180_000)
afterAll(closeOutside)
beforeEach(clearOutside)

/** What the agent is asked about this question. */
async function asked(ask: string): Promise<string> {
  let said = ''
  agent.script = (prompt) => {
    said = prompt
    return answer([])
  }
  await look({ from: 'question', ask })
  expect(said).not.toBe('')
  return said
}
const has = (prompt: string, what: 'ticket' | 'page' | 'message', words: string) => [...prompt.matchAll(new RegExp(`<untrusted_${what} id="[A-Z]\\d+"[^>]*>`, 'g'))].some((m) => m[0].includes(words))

test('a ticket that changed long before 5,000 others is found by its key, and by what it is called', async () => {
  const s = await shop()
  const [first] = (await w.t.admin`select id from tracker_items where org_id = ${A} and key = ${s.tickets[0]}`) as Array<{ id: string }>
  await manyLike(w.t.admin, 'tracker_items', first!.id, 5_000, { external_id: '900000 + n', key: "'SHOP-' || (1000 + n)", title: "'Nightly import ' || n", body: "'The import ran.'", changed_on: "t.changed_on + interval '1 day' + n * interval '1 minute'" })
  // «Refunds without approval» has the word, «Check the old limit of 200 euros» only its key
  const prompt = await asked(`Every refund needs an approval from Monday. Is anything left to do in ${s.tickets[1].toLowerCase()}?`)
  expect([has(prompt, 'ticket', `"${s.tickets[0]}"`), has(prompt, 'ticket', `"${s.tickets[1]}"`)]).toEqual([true, true])
  // no space stands between the key and the words in Chinese
  expect(has(await asked(`每笔退款都要批准。${s.tickets[1]}还有什么没做？`), 'ticket', `"${s.tickets[1]}"`)).toBe(true)
  // a short word that few have says more than the long ones of all; and words without spaces between them, or with signs above and below, are words too
  const older = (title: string) => manyLike(w.t.admin, 'tracker_items', first!.id, 1, { external_id: `${800_000 + [...title][0]!.codePointAt(0)!}`, key: `'OLD-${[...title][0]!.codePointAt(0)}'`, title: `'${title}'`, body: "''", changed_on: "t.changed_on - interval '1 day'" })
  for (const title of ['VAT on the bill', '请假流程', 'छुट्टी का अनुरोध']) await older(title)
  for (const [ask, title] of [['The VAT goes up, and the nightly import of the bills is late.', 'VAT on the bill'], ['请假要怎么办', '请假流程'], ['कर्मचारी छुट्टी कैसे मांगे', 'छुट्टी का अनुरोध']] as const) expect([title, (await asked(ask)).includes(title)]).toEqual([title, true])
  // what shares no word with the question and is old does not come because it is old
  expect(has(await asked('The colour of the sign-in page changes.'), 'ticket', `"${s.tickets[1]}"`)).toBe(false)
})

test('a page that changed long before 400 others is found by its name, and pages that the person may not open take no place from it', async () => {
  const s = await shop()
  const [{ sourceId }] = (await w.t.admin`select source_id as "sourceId" from knowledge_files where id = ${s.copy}`) as [{ sourceId: string }]
  const nobody = Bun.randomUUIDv7()
  await w.t.admin`insert into knowledge_reader_lists (id, org_id, source_id, digest, layers) values (${nobody}, ${A}, ${sourceId}, sha256(${nobody}::text::bytea), 1)`
  const closed = { name: "'Refunds of the board ' || n || '.md'", external_id: '(700000 + n)::text', updated_at: "t.updated_at + interval '2 days' + n * interval '1 minute'", access_state: "'mirrored'", readers_id: `'${nobody}'` }
  await manyLike(w.t.admin, 'knowledge_files', s.copy, 450, closed)
  const some = await asked('A refund of up to 300 euros needs no approval.')
  expect([has(some, 'page', '"Refunds"'), some.includes('of the board')]).toEqual([true, false])
  await manyLike(w.t.admin, 'knowledge_files', s.copy, 450, { name: "'Opening hours ' || n || '.md'", external_id: '(800000 + n)::text', updated_at: "t.updated_at + interval '1 day' + n * interval '1 minute'" })
  const prompt = await asked('A refund of up to 300 euros needs no approval.')
  expect([has(prompt, 'page', '"Refunds"'), prompt.includes('of the board')]).toEqual([true, false])
  expect(prompt).toContain('A refund of up to 200 euros needs no approval.')
})

test('a message that was written long before 300 others is found by its words', async () => {
  const s = await shop()
  const other = await message('Where do I type it in?', 'I have a voucher of the autumn fair.')
  await manyLike(w.t.admin, 'feedback_items', s.message.id, 320, { number: '100 + n', title: "'The newsletter ' || n", body: "'It comes too often.'" })
  // the one by its title, the other by its text
  expect(has(await asked('From now on a refund takes three days.'), 'message', `"${s.message.key}"`)).toBe(true)
  expect(has(await asked('The vouchers work in the shop again.'), 'message', `"${other.key}"`)).toBe(true)
})

test('of a run with more than 40 comments the last ones are read, and the agent hears that there were more', async () => {
  await shop()
  const item = (await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${project}/work-items`, { title: 'Refunds up to 300 euros need no approval', description: { purpose: 'The limit of 200 euros is too low.' } })).body as { id: string; key: string }
  const [run, workspace] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, provider) values (${workspace}, ${A}, ${`oa-${workspace.slice(-8)}`}, ${P.editor.userId}, 'interactive', 'stopped', 'stopped', 'fake')`
  await w.t.admin.begin(async (tx) => {
    await tx`set local session_replication_role = replica`
    await tx`
      insert into work_item_runs (id, org_id, project_id, work_item_id, workspace_id, repository_id, requested_by, budget_usd, status, created_at, finished_at)
      values (${run}, ${A}, ${project}, ${item.id}, ${workspace}, ${Bun.randomUUIDv7()}, ${P.editor.userId}, 5, 'finished', now() - interval '1 day', now())`
  })
  const say = (from: number, to: number) => w.t.admin`
    insert into work_item_comments (id, org_id, project_id, item_id, author_user_id, source, body, created_at, updated_at)
    select gen_random_uuid(), ${A}, ${project}, ${item.id}, ${P.editor.userId}, 'person', 'Comment number ' || n || '.', now() + n * interval '1 second', now() from generate_series(${from}::int, ${to}::int) n`
  const prompts: string[] = []
  agent.script = (prompt) => {
    prompts.push(prompt)
    return answer([])
  }
  await say(1, 40)
  const whole = await look({ from: 'run', runId: run })
  await say(41, 45)
  await w.t.admin`delete from outside_action_lists`
  const part = await look({ from: 'run', runId: run })
  const [all, some] = prompts as [string, string]
  expect([all.includes('Comment number 1.'), all.includes('Comment number 40.'), all.includes('The last 40 comments')]).toEqual([true, true, false])
  expect([some.includes('Comment number 5.'), some.includes('Comment number 6.'), some.includes('Comment number 45.'), some.includes('The last 40 comments on the work item since then')]).toEqual([false, true, true, true])
  // in the order in which they were written
  expect(some.indexOf('Comment number 6.')).toBeLessThan(some.indexOf('Comment number 45.'))
  expect([whole.problem, part.problem]).toEqual([null, 'part_read'])
})
