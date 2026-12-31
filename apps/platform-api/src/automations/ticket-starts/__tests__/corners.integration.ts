/**
 * DOR-7 (#2312): tickets that are not the usual ones. One without a text; one with a table, a picture, a macro and Japanese; a project whose
 * key changes while an agent works; an account that may read and not comment; a workflow that refuses; three changes within ten seconds.
 * Against PostgreSQL and the made-up Jiras. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { JiraText } from '../../../../test/fakes/fake-jira.ts'
import { server } from '../../../trackers/__tests__/trackers-world.ts'
import { set } from '../../../trackers/sync/__tests__/sync-world.ts'
import { app, assign, cloud, close, comment, fresh, item, jiraText, lastThread, later, minute, open, ours, P, report, runs, says, settle, settingsPath, shop, T, w } from './world.ts'

setDefaultTimeout(60_000)
beforeAll(() => open('corners'), 120_000)
afterAll(close)
beforeEach(async () => {
  server.clearFaults()
  await fresh()
})

const text = (words: string) => ({ type: 'text', text: words })
const cell = (type: string, words: string) => ({ type, attrs: {}, content: [{ type: 'paragraph', content: [text(words)] }] })
/** Japanese, a table, a picture and a macro, as Cloud's editor writes them and as Data Center shows them. */
const RICH: JiraText = {
  adf: {
    type: 'doc',
    version: 1,
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [text('請求書で支払う')] },
      { type: 'table', attrs: {}, content: [{ type: 'tableRow', content: [cell('tableHeader', '国'), cell('tableHeader', '上限')] }, { type: 'tableRow', content: [cell('tableCell', '日本'), cell('tableCell', '80 000 円')] }] },
      { type: 'mediaSingle', attrs: { layout: 'center' }, content: [{ type: 'media', attrs: { id: '6e7c7f2c-dd7a-499c-bceb-6f32bfbf30b5', type: 'file', collection: '', alt: '画面.png' } }] },
      { type: 'extension', attrs: { extensionType: 'com.atlassian.confluence.macro.core', extensionKey: 'roadmap', parameters: {} } },
      { type: 'paragraph', content: [text('領収書は不要です。')] },
    ],
  },
  html: '<h2>請求書で支払う</h2><table><tbody><tr><th>国</th><th>上限</th></tr><tr><td>日本</td><td>80 000 円</td></tr></tbody></table><p><span class="image-wrap"><img src="/secure/attachment/1/x.png" alt="画面.png"/></span></p><p>領収書は不要です。</p>',
}

for (const of of ['cloud', 'own'] as const) {
  describe(of === 'cloud' ? 'Jira Cloud' : 'Jira Data Center', () => {
    test('a ticket without a text, and one with a table, a picture and a macro in Japanese', async () => {
      const s = await shop({ of })
      const empty = s.p.addTicket({ title: '請求書', by: s.ann })
      await assign(s, empty, s.agent)
      expect(T.starts.at(-1)!.context![0]).toEqual({ title: `The ticket ${empty}`, text: '請求書\n\n(The ticket has no text.)' })

      const rich = s.p.addTicket({ title: '支払い方法「請求書」を追加する 🧾', text: RICH, by: s.ann })
      await assign(s, rich, s.agent)
      const start = T.starts.at(-1)!
      expect(start.title).toBe(`${rich}: 支払い方法「請求書」を追加する 🧾`)
      const ticket = start.context![0]!.text
      for (const words of ['請求書で支払う', '| 日本 | 80 000 円 |', '画面.png', '領収書は不要です。']) expect(ticket).toContain(words)
      // what the ticket says is information, and never stands in the task
      expect(start.task).not.toContain('領収書')

      // an answer in Japanese arrives as it was typed, and so does the report
      await says(report('半分できました。', 'blocked', { text: 'どの通貨ですか？', suggestions: ['円', 'ユーロ'] }))
      expect(ours(s, rich).at(-1)).toContain('どの通貨ですか？')
      await comment(s, rich, '円でお願いします')
      expect(lastThread().told.at(-1)).toBe('円でお願いします')
      await says(report('請求書で支払えます。'))
      await later(120_000)
      expect(ours(s, rich).at(-1)).toContain('請求書で支払えます。')
      expect(ours(s, rich)).toHaveLength(3)
    })
  })
}

describe('what changes around the agent', () => {
  test('the project gets another key while an agent works: it goes on, writes under the new one, and hears its answers', async () => {
    const s = await shop()
    const key = s.p.addTicket({ title: 'A', by: s.ann })
    await assign(s, key, s.agent)
    s.jira.rekey('SHOP', 'STORE')
    const now = key.replace('SHOP', 'STORE')
    try {
      await says(report('Half of it.', 'blocked', { text: 'Which currency?', suggestions: [] }))
      expect(ours(s, now)).toHaveLength(2)
      await comment(s, now, 'Euro')
      expect(lastThread().told.at(-1)).toBe('Euro')
      // the copy learns the key within the hour
      w.clock.now += 61 * 60_000
      await minute(s.trackerId)
      await settle()
      expect((await app.call(P.owner, 'GET', settingsPath(s.trackerId))).body.item.key).toBe('STORE')
      expect(await runs()).toMatchObject([{ state: 'working', round: 1 }])
      const next = s.p.addTicket({ title: 'B', by: s.ann })
      expect(next).toStartWith('STORE-')
      await assign(s, next, s.agent)
      expect(ours(s, next)).toHaveLength(1)
      expect(await runs()).toHaveLength(2)
    } finally {
      s.jira.rekey('STORE', 'SHOP')
    }
  })

  test('the account may read and not comment any more: the work goes on, the page says what is wrong, and the report comes when it may again', async () => {
    const s = await shop()
    s.agent.without.push('ADD_COMMENTS')
    const key = s.p.addTicket({ title: 'A', by: s.ann })
    await assign(s, key, s.agent)
    expect(await runs()).toMatchObject([{ state: 'working', thread_state: 'working' }])
    const problem = async () => (await app.call(P.owner, 'GET', settingsPath(s.trackerId))).body.item.problem as string | null
    expect([ours(s, key), await problem()]).toEqual([[], 'comment_refused'])
    const asked = server.requests
    await later(3_600_000)
    expect(server.requests - asked).toBeLessThan(5)
    s.agent.without.length = 0
    await says(report('Done.'))
    await later(120_000)
    expect(ours(s, key).at(-1)).toContain('Done.')
    expect(await problem()).toBeNull()
  })

  test('the workflow does not let the ticket go on: the work goes on, and the comments come', async () => {
    const s = await shop()
    cloud.workflow([{ to: 'To Do' }, { to: 'In Progress', refuses: 'Only the lead can start work.' }, { to: 'Done' }])
    try {
      const key = s.p.addTicket({ title: 'A', by: s.ann })
      await item({}, `${s.address}/browse/${key}`)
      await set(s.trackerId, { owners: { status: 'nexgile' } })
      await later(60_000)
      await assign(s, key, s.agent)
      await later(60_000)
      expect(s.jira.see(key).status).toBe('To Do')
      expect(await runs()).toMatchObject([{ state: 'working', thread_state: 'working' }])
      await says(report('Done.'))
      await later(120_000)
      expect(ours(s, key)).toHaveLength(2)
      expect(ours(s, key).at(-1)).toContain('Done.')
    } finally {
      cloud.workflow([])
    }
  })

  test.each([0, 1_500, 4_000])('assigned, taken away and assigned again within ten seconds, %p ms apart: one thread, one comment, and it works', async (apart) => {
    const s = await shop()
    const key = s.p.addTicket({ title: 'A', text: jiraText('Rounding.'), by: s.ann })
    for (const to of [s.agent, null, s.agent]) {
      s.jira.change(key, { assignee: to, by: s.ann })
      if (apart > 0) await later(apart)
    }
    await later(30_000)
    expect(await runs()).toMatchObject([{ state: 'working', round: 1, thread_state: 'working' }])
    expect([T.at.size, lastThread().running]).toEqual([1, true])
    expect(ours(s, key)).toHaveLength(1)
    expect(ours(s, key)[0]).not.toContain('I stopped')
  })
})
