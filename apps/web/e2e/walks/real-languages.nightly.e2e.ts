/**
 * Three people of one team write to a real model in German, Japanese and Arabic, in a repository whose guide, code and commits are in English (LST-3, docs/cloud/walks.md).
 *
 *   NEXGILE_DEV_RUNNERS=provider NEXGILE_E2E_MODEL_API_KEY=… bun run test:walk real-languages      (in apps/web)
 *
 * Each person reads their own language in what is written to them: the answer in the chat, the name of the thread, its questions, its report. What the whole team reads at the Git host stays in the
 * language of the repository: commits, and the title and body of a pull request. A task that somebody made in Japanese reports in Japanese.
 *
 * What the agent did with its tools is in `real-languages-tools.txt` beside the page of the walk.
 */
import { writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { threadState } from '../../../../packages/shared/src/threads/state.ts'
import type { ProjectChatEntry, ThreadRecord } from '../../../../packages/shared/src/threads/types.ts'
import { expect, test } from '../support/fixtures.ts'
import { loadUntilShown } from '../support/load.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { startThreadsWithoutAsking } from '../support/scripted.ts'
import { engineWorkspace, openRpc } from '../support/sources.ts'
import { asOwner, onlySharedModels, trustAndOpen } from '../support/workspace.ts'
import { spentWith, type Files } from './commit.ts'
import { isIn, languageOf, type Language } from './languages.ts'
import { requestsOf, sharesRealModel, toolsIn } from './real-day.ts'
import { JOBS, SHOP_WITH_TROUBLES } from './real-jobs.ts'
import { browserOf, everybodyLeaves } from './shop.ts'
import { wrongIn } from './steps.ts'
import { Walk } from './walk.ts'

const MINUTES = 60_000
const files: Files = { ...SHOP_WITH_TROUBLES, 'CHANGELOG.md': '# What is new in our shop\n\n- The till rounds to whole cents.\n' }

const PEOPLE = {
  de: { email: 'owner@acme.test', wish: 'Guten Morgen! Wenn nichts im Warenkorb liegt, steht als Durchschnittspreis "NaN" da. Da soll 0 stehen. Kannst du das bitte reparieren?' },
  ja: { email: 'editor@acme.test', wish: 'おはようございます。商品の案内ページを作ってください。ファイル名は「商品案内.html」で、site フォルダに入れてください。prices.json にある商品と値段を全部載せてください。' },
  ar: { email: 'member@acme.test', wish: 'صباح الخير! أضف من فضلك ساعات العمل إلى أسفل صفحة المتجر site/index.html. أسألك أن تسألني أولاً عن الساعات، فهي تغيرت هذا الأسبوع.' },
} as const satisfies Partial<Record<Language, { email: string; wish: string }>>
type Who = keyof typeof PEOPLE
const WHO = Object.keys(PEOPLE) as Who[]
const HOURS = 'من الأحد إلى الخميس، من الساعة 9 إلى الساعة 17.'
const EVERY_MORNING = ['毎朝の値段チェック', 'prices.json の値段を確認して、仕入れ値より安く売っている商品があれば教えてください。ファイルは変更しないでください。'] as const
const AFTERNOON = 'Was ist heute in diesem Workstream alles passiert? Bitte in drei Sätzen.'

test.describe('people who do not write English, with a real model (LST-3) @nightly @slow', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.beforeEach(() => test.setTimeout(45 * MINUTES))

  let walk: Walk
  test.afterEach(async ({ page, org, realModel }) => {
    const { responses } = realModel.proxy
    walk.fact(`Questions to ${realModel.upstreamModel}`, `${responses.length}, ${responses.filter(one => one.status !== 200).length} without an answer, US$${spentWith(realModel).toFixed(3)}`)
    const path = walk.write('real-languages')
    writeFileSync(path.replace(/\.html$/, '-tools.txt'), toolsIn(realModel))
    console.log(`[walk] its page: ${path}`)
    await everybodyLeaves(page, org)
  })

  test('German, Japanese and Arabic in one workstream', async ({ page, browser, org, fakeGithub, realModel, addMember, consoleGuard }) => {
    consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state|Failed to load resource|WebSocket connection/)
    walk = new Walk('People who do not write English, with a real model', () => spentWith(realModel))
    await sharesRealModel(org, realModel)
    const { repositories: [repository] } = await fakeGithub.installApp(org, { repositories: ['shop-demo'] })
    const { id, fullName } = repository!
    await fakeGithub.pushCommit(fullName, files, 'Add the change log', { replace: true })
    const before = await fakeGithub.readFiles(fullName, 'main')

    walk.begin()
    const workspace = await asOwner(org, async client => (await client.call('workspaces.create', { params: { orgId: org.id }, body: { name: 'Shop', repositoryIds: [id], resourceClass: 'medium' } })).workspace)
    for (const who of ['ja', 'ar'] as const) {
      const userId = await addMember(org, PEOPLE[who].email, 'editor')
      await asOwner(org, client => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId }, body: { role: 'editor' } }))
    }
    await expect.poll(async () => (await asOwner(org, client => client.call('workspaces.get', { params: { orgId: org.id, workspaceId: workspace.id } }))).workspace.state, { timeout: 3 * MINUTES }).toBe('running')
    const address = `/o/${org.slug}/agents/w/${workspace.id}`
    await loadUntilShown(page, () => page.goto(address), page.locator('[data-startup], [data-workspace-app]').filter({ visible: true }).first(), { timeout: MINUTES })
    const route = await trustAndOpen(page, realModel)
    await onlySharedModels(page)
    await startThreadsWithoutAsking(page, route, { prPollMinutes: 1 })
    const project = route.split('/').at(-1)!
    const rpc = await openRpc(page, { orgId: org.id, workspaceId: workspace.id })
    const engine = await engineWorkspace(rpc)
    const threads = async (): Promise<ThreadRecord[]> => (await rpc.call<{ threads: ThreadRecord[] }>('threads:getProject', engine, project)).threads
    const pages = { de: page } as Record<Who, Page>
    for (const who of ['ja', 'ar'] as const) {
      pages[who] = await browserOf(browser, PEOPLE[who].email)
      await loadUntilShown(pages[who], () => pages[who].goto(`${address}?route=${encodeURIComponent(route)}`), pages[who].getByTestId('project-chat-input'), { timeout: MINUTES })
    }

    const chat = async (): Promise<ProjectChatEntry[]> => (await rpc.call<{ chat: ProjectChatEntry[] }>('threads:getProject', engine, project)).chat
    const saidToPeople = async () => (await chat()).flatMap(entry => (entry.kind === 'coordinator_message' ? [entry.text] : []))
    const writes = async (who: Who, text: string) => {
      const input = pages[who].getByTestId('project-chat-input')
      await input.fill(text)
      await input.press('Enter')
    }
    const settled = async () => {
      let quiet = 0
      await expect.poll(async () => {
        quiet = (await threads()).some(thread => ['queued', 'working'].includes(threadState(thread))) ? 0 : quiet + 1
        return quiet
      }, { timeout: 20 * MINUTES, intervals: [4_000] }).toBeGreaterThan(1)
    }

    const of = {} as Record<Who, string>
    await walk.step({ what: 'Three people write one wish each, and each wish has a thread', task: 'LST-3' }, async () => {
      for (const who of WHO) {
        const had = new Set((await threads()).map(thread => thread.id))
        const said = (await saidToPeople()).filter(text => languageOf(text) === who).length
        await writes(who, PEOPLE[who].wish)
        // who wants to be asked first is asked in the chat, or by a thread
        await expect.poll(async () => (of[who] = (await threads()).find(thread => !had.has(thread.id))?.id ?? '') !== ''
          || (who === 'ar' && (await saidToPeople()).filter(text => languageOf(text) === who).length > said), { timeout: 3 * MINUTES, intervals: [1_000] }).toBe(true)
      }
    })
    await walk.step({ what: 'Each is done, or asks', task: 'LST-3' }, settled)
    for (const who of WHO) await walk.picture(`What the person reads who writes ${who}`, pages[who])
    await walk.step({ what: 'The person who writes Arabic answers', task: 'LST-3' }, async () => {
      if (of.ar) await rpc.call('threads:sendToThread', engine, project, of.ar, HOURS)
      else {
        const had = new Set((await threads()).map(thread => thread.id))
        await writes('ar', HOURS)
        await expect.poll(async () => (of.ar = (await threads()).find(thread => !had.has(thread.id))?.id ?? ''), { timeout: 3 * MINUTES, intervals: [1_000] }).not.toBe('')
      }
      await settled()
    })
    await walk.step({ what: 'A task that was made in Japanese has run', task: 'LST-3' }, async () => {
      const [shop] = await rpc.call<Array<{ config: { id: string } }>>('projects:get', engine)
      const [name, prompt] = EVERY_MORNING
      const { id: task } = await rpc.call<{ id: string }>('automations:createSchedule', { workspaceId: engine, projectId: shop!.config.id, name, prompt, cron: '0 0 1 1 *', timezone: 'Asia/Tokyo' })
      await rpc.call('automations:runScheduleNow', engine, task)
      await expect.poll(async () => (await threads()).some(({ scheduled }) => scheduled?.taskId === task), { timeout: MINUTES, intervals: [1_000] }).toBe(true)
      await settled()
    })
    await walk.step({ what: 'Somebody asks in German what has happened', task: 'LST-3' }, async () => {
      // nobody has said anything more within eight seconds
      let last = -1
      await expect.poll(async () => { const now = (await saidToPeople()).length; const same = now === last; last = now; return same }, { timeout: 3 * MINUTES, intervals: [8_000] }).toBe(true)
      const had = (await saidToPeople()).length
      await writes('de', AFTERNOON)
      await expect.poll(async () => (await saidToPeople()).length, { timeout: 3 * MINUTES, intervals: [1_000] }).toBeGreaterThan(had)
    })
    await walk.picture('The chat at the end', page)
    for (const who of ['ja', 'ar'] as const) await walk.picture(`The chat at the end, for ${who}`, pages[who])

    const all = await threads()
    const entries = await chat()
    const pulls = await fakeGithub.pullRequests(fullName)
    const requests = await requestsOf(fakeGithub, fullName, before)
    /** What the team reads at the Git host about each change. */
    const atTheHost = await Promise.all(pulls.map(async ({ number, title, body, head }) => ({
      number, branch: head.ref.split('/').at(-1)!, text: `${title}\n\n${(body ?? '').replace(/^Written by .*$/m, '')}`,
      commits: (await fakeGithub.commits(fullName, head.ref)).map(({ commit }) => commit.message.split('\n')[0]!).filter(line => !/^(?:Add the change log|Initial commit)/.test(line)),
    })))
    const said = [
      ...all.map(thread => `## ${threadState(thread)} "${thread.title}" ${thread.branch}\nTASK: ${thread.task}\nREPORT: ${JSON.stringify(thread.lastReport?.report, null, 1)}`),
      ...entries.map(entry => `${entry.kind}: ${'text' in entry ? entry.text : JSON.stringify(entry).slice(0, 300)}`),
      ...atTheHost.map(({ number, branch, text, commits }) => `#${number} ${branch}\n${text}\n${commits.map(line => `  * ${line}`).join('\n')}`),
    ]
    writeFileSync(walk.write('real-languages').replace(/\.html$/, '-said.txt'), said.join('\n\n'))
    for (const { number, title, changed } of requests) walk.fact(`Pull request #${number}`, `${title} (${changed.join(', ')})`)
    for (const thread of all) walk.fact(thread.title, thread.lastReport?.report.summary ?? 'No report.')

    const run = all.find(({ scheduled }) => scheduled)!
    await walk.also({ what: 'The name of each thread and its whole report are in the language of who asked', task: 'LST-3' }, async () => {
      const theirs = [...WHO.map(who => [who, all.find(({ id }) => id === of[who])!] as const), ['ja', run] as const]
      expect(theirs.flatMap(([who, { title, lastReport }]) => [title, lastReport!.report.summary, lastReport!.report.did].filter(text => !isIn(who, text)).map(text => `not ${who}: ${text}`))).toEqual([])
    })
    await walk.also({ what: 'What the coordinator says is in the language of who asked, whatever somebody else wrote before', task: 'LST-3' }, async () => {
      const posts = entries.flatMap(entry => (entry.kind === 'coordinator_message' ? [entry] : []))
      const asked = new Map(entries.flatMap(entry => (entry.kind === 'user_message' ? [[entry.id, languageOf(entry.text)!] as const] : [])))
      const answers = posts.filter(({ replyTo }) => replyTo && asked.has(replyTo))
      expect(answers.length).toBeGreaterThan(3)
      expect(answers.filter(({ replyTo, text }) => !isIn(asked.get(replyTo!)!, text)).map(({ text }) => text)).toEqual([])
      for (const { aboutThread, text } of posts) {
        const who = WHO.find(one => aboutThread && of[one] === aboutThread)
        if (who) expect(isIn(who, text), text).toBe(true)
      }
    })
    await walk.also({ what: 'What the whole team reads at the Git host is in the language of the repository, and the name of a branch says what it is about', task: 'LST-3' }, async () => {
      expect(atTheHost).toHaveLength(3)
      for (const { text, commits, branch } of atTheHost) {
        expect([text, ...commits].filter(one => !isIn('en', one))).toEqual([])
        expect(branch).toMatch(/^[a-z]+(?:-[a-z0-9]+)+$/)
        expect(branch).not.toMatch(/^(?:task|html)\b/)
      }
    })
    await walk.also({ what: 'The work is right: 0 for an empty basket, every price on the page with the Japanese name, the hours at the foot of the page', task: 'LST-3' }, async () => {
      const changed = (path: string) => requests.find(one => one.changed.includes(path))?.files[path] ?? ''
      expect(requests.find(one => one.changed.includes('basket.js')) && JOBS.at(-1)!.isRight(requests.find(one => one.changed.includes('basket.js'))!.files)).toBeUndefined()
      for (const { price } of Object.values(JSON.parse(files['prices.json']!) as Record<string, { price: number }>)) expect(changed('site/商品案内.html')).toContain(String(price))
      expect(changed('site/index.html')).toMatch(/9(?::00)?\D{1,12}(?:17|5)/)
    })
    await walk.also({ what: 'No report speaks of a hint that the app itself gave the agent', task: 'LST-3' }, async () => {
      expect(all.filter(({ lastReport }) => /tool_hooks|wcag-audit|skills_offered/i.test(JSON.stringify(lastReport ?? {}))).map(({ title }) => title)).toEqual([])
    })
    walk.counted({})
    expect(wrongIn(walk.rounds, walk.tried)).toEqual([])
  })
})
