/**
 * EVR-3 measured: twenty recordings in five languages (`fixtures/dictation/README.md`), said into the microphone of a page and turned into text by the real
 * model on this computer, in a workspace whose repository has the ten files that are named. It counts the wrong words and the time from the end of a
 * sentence to its text, prints them, and fails above the limits of the issue: 15 of 100 words.
 *
 * The models come from huggingface.co through the platform (80 and 252 MB), so it is not in the usual run. Hindi and Japanese take the middle one, which is
 * what the page proposes for them. In runner containers only (`NEXGILE_DEV_RUNNERS=provider`).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { setFlag } from './support/admin.ts'
import { expect, test } from './support/fixtures.ts'
import { madeUpMicrophone, sayFile } from './support/microphone.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { asOwner, createSettledWorkspace, deleteWorkspaces, trustAndOpen } from './support/workspace.ts'

const FOLDER = join(import.meta.dirname, 'fixtures', 'dictation')
interface Recording { id: string; language: string; text: string }
/** `DICTATION_VOICES=de,fr`: those alone, for a look in between. */
const ONLY = process.env.DICTATION_VOICES?.split(',')
const RECORDINGS = (JSON.parse(readFileSync(join(FOLDER, 'texts.json'), 'utf8')) as Recording[]).filter(({ language }) => !ONLY || ONLY.includes(language))
const NAMES = [...new Set(RECORDINGS.flatMap(({ text }) => text.match(/[a-z]+\.[a-z]{2,4}(?![a-z])/g) ?? []))]
const MODELS = [{ model: 'small', languages: ['de', 'fr', 'es'] }, { model: 'middle', languages: ['hi', 'ja'] }] as const
const WRONG_MOST = 0.15

/** Words without case and punctuation; Japanese has no spaces, so its signs. A name of a file is one word. */
function wordsOf(text: string, language: string): string[] {
  const words = text.normalize('NFKC').replace(/ँ/g, 'ं').toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s.]/gu, ' ').replace(/\.(?=\s|$)|।/gu, ' ').split(/\s+/).filter(Boolean)
  if (language !== 'ja') return words
  return words.flatMap((word) => {
    const name = NAMES.find((one) => word.startsWith(one))
    return [...(name ? [name] : []), ...word.slice(name?.length ?? 0)]
  })
}

/** Words that are wrong, missing or too many. */
function wrong(wanted: readonly string[], heard: readonly string[]): number {
  let row = Array.from({ length: heard.length + 1 }, (_, i) => i)
  wanted.forEach((word, i) => {
    const next = [i + 1]
    heard.forEach((other, j) => next.push(Math.min(row[j + 1]! + 1, next[j]! + 1, row[j]! + (word === other ? 0 : 1))))
    row = next
  })
  return row.at(-1)!
}

const composer = (page: Page) => page.locator('[data-composer-content] [contenteditable="true"]').first()

// Drawing a film takes a core from the model whose time is measured
test.use({ video: 'off' })
test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank')
  await deleteWorkspaces(org)
})

test('twenty recordings in five languages on this computer: how many words are wrong, and how long one waits @nightly', async ({ page, org, fakeGithub, fakeModel }) => {
  test.setTimeout(20 * 60_000)
  await setFlag('cloud.dictation_languages', '--enabled', 'true', '--allow-org', org.slug)
  const params = { orgId: org.id }
  await asOwner(org, (client) => client.call('ai.dictation.put', { params, body: { expectedVersion: 0, place: { kind: 'browser' } } }))
  const { repositories } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  await fakeGithub.pushCommit(repositories[0]!.fullName, Object.fromEntries(NAMES.map((name) => [`src/${name}`, `${name}\n`])), 'The files that are named')
  const workspace = await createSettledWorkspace(org, { name: 'hello-world', repositoryIds: [repositories[0]!.id] })
  await madeUpMicrophone(page)
  const sent: string[] = []
  page.on('request', (request) => { if ((request.postDataBuffer()?.length ?? 0) > 20_000) sent.push(request.url()) })
  await page.goto(`/o/${org.slug}/agents/w/${workspace.id}`)
  await trustAndOpen(page, fakeModel)
  await page.keyboard.press('Alt+n')
  await expect(composer(page)).toBeFocused({ timeout: 30_000 })

  const lines: Array<{ id: string; model: string; wrong: number; words: number; seen: number; seconds: number; heard: string }> = []
  for (const { model, languages } of MODELS) {
    const recordings = RECORDINGS.filter(({ language }) => (languages as readonly string[]).includes(language))
    if (recordings.length === 0) continue
    await page.locator('[data-dictation-mic]').click()
    if (model === 'small') await page.locator('[data-dictation-fetch]').click()
    const bar = page.locator('[data-dictation-bar]')
    await expect(bar).toHaveAttribute('data-dictation-bar', 'listening', { timeout: 4 * 60_000 })
    if (model !== 'small') {
      await bar.getByRole('button', { name: en('dictation.options') }).click()
      await page.locator('[data-dictation-options] select').first().selectOption(`browser:${model}`)
      await expect(page.locator('[data-dictation-options] select').first()).toHaveValue(`browser:${model}`, { timeout: 8 * 60_000 })
    }
    for (const { id, language, text } of recordings) {
      await composer(page).click()
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.press('Delete')
      const end = await sayFile(page, readFileSync(join(FOLDER, `${id}.ogg`)))
      // Until nothing of it is worked at any more. `seen`: from when on its words stood there, also as ones that may still change
      const { written, seen } = await page.evaluate(async () => {
        const box = document.querySelector<HTMLElement>('[data-composer-content] [contenteditable="true"]')!
        const wordsIn = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '')
        const from = performance.now()
        const changes: Array<{ at: number; text: string }> = []
        for (;;) {
          await new Promise((resolve) => setTimeout(resolve, 25))
          const text = `${box.textContent ?? ''}|${box.dataset.pending ?? ''}`
          const now = performance.now()
          if (text !== changes.at(-1)?.text) changes.push({ at: now, text })
          const isDone = !box.dataset.pending && !document.querySelector('[data-dictation-working]') && now - changes.at(-1)!.at > 1_500 && now - from > 2_500
          if (!isDone && now - from < 60_000) continue
          const last = wordsIn(text)
          const other = changes.findLastIndex((change) => wordsIn(change.text) !== last)
          return { written: changes.at(-1)!.at, seen: (changes[other + 1] ?? changes.at(-1)!).at }
        }
      })
      const heard = (await composer(page).textContent()) ?? ''
      const words = wordsOf(text, language)
      lines.push({ id, model, wrong: wrong(words, wordsOf(heard, language)), words: words.length, seen: Math.round((seen - end) / 100) / 10, seconds: Math.round((written - end) / 100) / 10, heard })
    }
    await page.locator('[data-dictation-stop]').click()
    await expect(bar).toHaveCount(0)
  }

  const share = (of: typeof lines) => of.reduce((sum, line) => sum + line.wrong, 0) / of.reduce((sum, line) => sum + line.words, 0)
  const report = [
    ...lines.map((line) => `${line.id} ${line.model} ${line.wrong}/${line.words}, there after ${line.seen} s, final after ${line.seconds} s  ${line.heard}`),
    ...[...new Set(RECORDINGS.map(({ language }) => language))].map((language) => `${language}: ${(share(lines.filter(({ id }) => id.startsWith(language))) * 100).toFixed(1)} %`),
    `all: ${(share(lines) * 100).toFixed(1)} %, names written right: ${RECORDINGS.filter(({ id, text }) => NAMES.some((name) => text.includes(name) && lines.find((line) => line.id === id)!.heard.includes(name))).length} of ${RECORDINGS.filter(({ text }) => NAMES.some((name) => text.includes(name))).length}`,
  ].join('\n')
  console.log(report)
  await test.info().attach('dictation-voices.txt', { body: report, contentType: 'text/plain' })
  expect(share(lines)).toBeLessThan(WRONG_MOST)
  expect(sent, 'no sound left the computer').toEqual([])
})
