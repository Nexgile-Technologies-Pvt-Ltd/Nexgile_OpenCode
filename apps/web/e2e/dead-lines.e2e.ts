/**
 * An open page goes on when its network goes away again and again (#2563). Nobody tells the service that a line is dead, and until the system gives up on it, it takes one of the places that a
 * person has: after some changes of the network the company map stood still, and an answer of Studio's assistant showed neither the next word nor its end. For the events of a project of
 * Specs the same is in `specs/specs-dead-lines.e2e.ts`.
 */
import { randomUUID } from 'node:crypto'
import { refund } from '../src/studio/changes/__tests__/made-up.ts'
import { askable, setCompanyMap } from './support/company-map-ask.ts'
import { openEntries, row, sendDrafts } from './support/company-map.ts'
import { closeShop, setDatabases, type Shop } from './support/databases.ts'
import { pageOverWay, type DeadLines } from './support/dead-lines.ts'
import { expect, test } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { inDatabase } from './studio/support/all-findings.ts'
import { assistant } from './studio/support/assistant.ts'
import { shareModel } from './studio/support/model.ts'
import { makeProject } from './studio/support/projects.ts'
import { leaveStudio, openStudio } from './studio/support/studio.ts'

test.beforeEach(() => test.skip(!!STAGING_DIR(), 'it changes switches, which the staging run may not'))

/** The answers of the service to these questions for a stream that were no stream. */
function refusals({ page }: DeadLines, stream: RegExp): string[] {
  const refused: string[] = []
  page.on('response', (answer) => void (stream.test(answer.url()) && answer.status() !== 200 && refused.push(`${answer.status()} ${answer.url()}`)))
  return refused
}

test.describe('the company map', () => {
  /** One word for each `id`: what comes from the same place is the same entry. */
  const word = (id: string, title: string) => [{ kind: 'word' as const, content: { id, title, description: 'Written while somebody looks.', source: { kind: 'person', ref: 'Olivia', place: id } } }]
  const STREAM = /\/company-map\/events/
  let shop: Shop | undefined
  let way: DeadLines | undefined
  let n = 0
  test.beforeEach(async ({ page, org, browser }) => {
    ;({ shop } = await askable(page, org, { notes: false }))
    way = await pageOverWay(browser, await page.context().storageState())
  })
  test.afterEach(async ({ page, org }) => {
    await way?.close()
    await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
    if (shop) await closeShop(shop)
    shop = undefined
  })

  test('the network goes away twelve times: each time the page shows what a program proposes then, and no stream is refused', async ({ page, org }) => {
    test.setTimeout(240_000)
    const refused = refusals(way!, STREAM)
    const proposes = async (when: string) => {
      const id = `line-${++n}`
      await sendDrafts(page, org, word(id, `Line ${n}`))
      await expect(row(way!.page, `word/${id}`), when).toBeVisible({ timeout: 10_000 })
    }
    await openEntries(way!.page, org)
    await proposes('at first')
    for (let drop = 1; drop <= 12; drop++) {
      const again = way!.page.waitForResponse((answer) => STREAM.test(answer.url()))
      way!.breaks(true)
      await way!.comesBack()
      await again
      await proposes(`after drop ${drop}`)
    }
    expect(refused).toEqual([])
  })

  test('the line dies and nobody says so: the page finds out by itself', async ({ page, org }) => {
    await way!.page.clock.install()
    await openEntries(way!.page, org)
    await sendDrafts(page, org, word('before', 'Before'))
    await expect(row(way!.page, 'word/before')).toBeVisible()
    await way!.hasLoadedAhead()
    way!.breaks(false)
    await sendDrafts(page, org, word('after', 'After'))
    const after = row(way!.page, 'word/after')
    await expect(after).toHaveCount(0)
    await expect(async () => {
      await way!.page.clock.fastForward('00:31')
      await expect(after).toBeVisible({ timeout: 1_000 })
    }).toPass({ timeout: 60_000 })
  })
})

test('Studio: the line of an answer is lost seven times, and each word and the end are there all the same', async ({ page, org, browser, scriptedModel, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow('net::ERR_NETWORK_CHANGED')
  await openStudio(page.request, org)
  let way: DeadLines | undefined
  try {
    await shareModel(page.request, org, await scriptedModel(assistant({})))
    const project = await makeProject(page.request, org, 'Refund a customer', Object.entries(refund()).map(([path, content]) => ({ path, content })))
    const [chat, answer, me] = [randomUUID(), randomUUID(), (await platformClient(page.request).call('me.get', {})).user.id]
    await inDatabase(`
      await sql\`insert into studio_chats (id, org_id, project_id, user_id, title) values (\${v.chat}, \${v.org}, \${v.project}, \${v.me}, 'Refunds')\`
      await sql\`insert into studio_chat_messages (id, org_id, chat_id, role, text, created_at, finished_at) values (gen_random_uuid(), \${v.org}, \${v.chat}, 'person', 'Who approves?', now() - interval '2 seconds', now())\`
      await sql\`insert into studio_chat_messages (id, org_id, chat_id, role, status) values (\${v.answer}, \${v.org}, \${v.chat}, 'assistant', 'streaming')\`
    `, { org: org.id, project: project.id, me, chat, answer })
    const writes = (text: string, status = 'streaming') => inDatabase(`
      await sql\`update studio_chat_messages set text = \${v.text}, seq = seq + 1, status = \${v.status}, finished_at = case when \${v.status} = 'done' then now() end where org_id = \${v.org} and id = \${v.answer}\`
    `, { org: org.id, answer, text, status })
    way = await pageOverWay(browser, await page.context().storageState())
    await way.page.goto(`/o/${org.slug}/studio/projects/${project.id}/assistant?chat=${chat}`)
    const answers = way.page.locator('[data-assistant-message="assistant"]')
    await expect(answers).toHaveCount(1)
    for (let drop = 1; drop <= 7; drop++) {
      way.breaks(true)
      await way.comesBack()
      await writes(Array.from({ length: drop }, (_, i) => `Word ${i + 1}.`).join(' '))
      await expect(answers, `after drop ${drop}`).toContainText(`Word ${drop}.`, { timeout: 15_000 })
    }
    await expect(way.page.locator('[data-assistant-stop]')).toBeVisible()
    await writes('The finance team approves.', 'done')
    await expect(answers).toContainText('The finance team approves.', { timeout: 15_000 })
    await expect(way.page.locator('[data-assistant-stop]')).toHaveCount(0)
  } finally {
    await way?.close()
    await leaveStudio(page, org)
  }
})
