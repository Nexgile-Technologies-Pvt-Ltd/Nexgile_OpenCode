/**
 * TRC-8 on the local stack (a fresh organisation, SPC-16's `specsTeam`): what an answer read of a long file, and its map.
 *
 * - Below an answer that read ten of the thirty chapters of a manual stands how many it read, and by keyboard the names of the
 *   others. The name of the file leads to it. It still stands there after a reload, for a reader on a small screen too.
 * - The contents of the file show the sentence an agent wrote of a chapter, and say who wrote it.
 *
 * No agent runs here: the answer is ended as the server ends it (`support/chat-turns.ts`). That the tools note what an agent opens is
 * tested against the database (`apps/platform-api/src/knowledge/outline/__tests__/outline.integration.ts`).
 */
import { createHash, randomUUID } from 'node:crypto'
import { longManual, MANUAL_CHAPTERS, USED_ITEM_DAYS } from '../../../platform-api/src/knowledge/__tests__/long-manual.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { finishCiting, literal, shareConnection, systemSql } from './support/chat-turns.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const READ = Object.keys(USED_ITEM_DAYS)
const UNREAD = MANUAL_CHAPTERS.filter((c) => !READ.includes(c))

async function upload(team: SpecsTeam, projectId: string, name: string, text: string): Promise<string> {
  const client = clientOf(team)
  const bytes = Buffer.from(text)
  const body = { files: [{ name, contentType: 'text/markdown', sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }] }
  const made = (await client.call('specs.knowledge.project.upload', { params: { orgId: team.orgId, projectId }, body }, { idempotencyKey: randomUUID() })).uploads[0]!
  const put = await fetch(made.url, { method: 'PUT', headers: made.headers, body: bytes })
  expect(put.ok, `the PUT answered ${put.status}`).toBe(true)
  await client.call('objects.complete', { params: { orgId: team.orgId, objectId: made.objectId } })
  await expect.poll(async () => (await client.call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: made.fileId } })).file.status, { timeout: 120_000, intervals: [500] }).toBe('ready')
  return made.fileId
}

test('an answer says which chapters of a long file it did not read, and the contents say what a chapter is about', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(240_000)
  const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Returns', key: 'RET' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const file = await upload(team, project.id, 'Returns manual.md', longManual())

  await shareConnection(team, model)
  const { page } = team.people[EDITOR]!
  const client = clientOf(team, team.people[EDITOR]!)
  const { chat } = await client.call('specs.agentChats.create', { params: { orgId: team.orgId, projectId: project.id }, body: {} }, { idempotencyKey: randomUUID() })
  await client.call('specs.agentChats.send', { params: { orgId: team.orgId, chatId: chat.id }, body: { text: 'Which countries take a used item back?' } }, { idempotencyKey: randomUUID() })
  await finishCiting(team.orgId, chat.id, `Ten countries take it back: ${READ.join(', ')}.`, { fileId: file, chapters: READ })

  const item = page.locator(`[data-chat-item="${chat.id}"]`)
  await openShown(page, team, `${specsPaths.project(team.orgSlug, project.key)}/ask`, item)
  await item.click()
  const read = page.locator('[data-answer-chapters]')
  await expect(read).toContainText('Returns manual.md: the answer read 10 of 30 chapters.')
  const others = read.locator('[data-answer-chapters-unread="20"]')
  await expect(others.getByText(UNREAD[0]!, { exact: true })).toBeHidden()
  await others.locator('summary').focus()
  await page.keyboard.press('Enter')
  for (const chapter of UNREAD.slice(0, 12)) await expect(others.getByText(chapter, { exact: true })).toBeVisible()
  await expect(others).toContainText('and 8 more')
  for (const chapter of READ) await expect(others.getByText(chapter, { exact: true })).toHaveCount(0)
  await expectNoSeriousViolations(page)

  await page.setViewportSize({ width: 320, height: 720 })
  await expect(read).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true)
  await page.setViewportSize({ width: 1280, height: 800 })
  await reloadShown(page, team, item)
  await item.click()
  await expect(read).toContainText('the answer read 10 of 30 chapters.')

  // what an agent wrote of two chapters, as its job keeps it
  const [austria, spain] = ['Austria', 'Spain'].map((title) => `
    insert into knowledge_chapters (org_id, file_id, reading, part_from, part_to, about)
    select c.org_id, c.file_id, (select id from knowledge_chunks where file_id = c.file_id and ordinal = 0), min(c.ordinal), max(c.ordinal) + 1, ${literal(`How the branch in ${title} takes parcels back.`)}
    from knowledge_chunks c where c.file_id = ${literal(file)} and c.heading_path[2] = ${literal(title)} group by c.org_id, c.file_id`)
  await systemSql([austria!, spain!])
  await read.getByRole('link', { name: 'Returns manual.md' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-knowledge-file-page]')).toBeVisible({ timeout: 30_000 })
  const contents = page.locator('[data-knowledge-contents]')
  await expect(contents).toBeVisible()
  if ((await contents.getAttribute('open')) === null) await contents.locator('summary').click()
  await expect(contents.locator('[data-contents-about]')).toHaveText(['How the branch in Austria takes parcels back.', 'How the branch in Spain takes parcels back.'])
  await expect(contents).toContainText('written by the agent')
  await expectNoSeriousViolations(page)
})
