/**
 * EVR-3: dictation in the person's language, everywhere one writes (docs/cloud/dictation.md), with the switch `cloud.dictation_languages`.
 *
 * The microphone is made up (`support/microphone.ts`), and so is the speech: words as tones, which the stack's speech service writes down again
 * (`infra/dev/made-up-speech.ts`). So every word that is said can be counted: whether it arrived, once, and in its place. The model in the browser is made
 * up in the same way here; the real one and real voices are in `dictation-voices.nightly.e2e.ts`.
 */
import type { Page } from '@playwright/test'
import { hearTones, sayInTones, type MadeUpSentence, writtenDown } from '../../../infra/dev/made-up-speech.ts'
import { runSelectionAction } from './specs/support/document-actions.ts'
import { editorContent, editorSpec, openDocument, seedDocument, selectText, untilStored } from './specs/support/spec-editor.ts'
import { clientOf, specsPaths, test as specs, type SpecsTeam } from './specs/support/specs-fixtures.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { isMicrophoneOpen, madeUpMicrophone, refuse, say, sleeps, timesAsked, unplug } from './support/microphone.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'
import { animationsDone, holds } from './support/waits.ts'
import { asOwner, createSettledWorkspace, deleteWorkspaces, shareModel, trustAndOpen } from './support/workspace.ts'

const RATE = 48_000
const speak = (page: Page, ...sentences: MadeUpSentence[]) => say(page, sayInTones(sentences, { sampleRate: RATE }), RATE)
/** "Bitte ändere die Rundung in total Punkt TS", "und starte danach Tests", "noch einmal." */
const CHANGE: MadeUpSentence = ['de', 0, 1, 2, 3, 4, 5, 6, 7]
const START: MadeUpSentence = ['de', 8, 9, 10, 11]
const AGAIN: MadeUpSentence = ['de', 12]
const textOf = (...sentences: MadeUpSentence[]) => writtenDown(sentences).join(' ')

const switchOn = (slug: string) => setFlag('cloud.dictation_languages', '--enabled', 'true', '--allow-org', slug)
/** A connection whose provider turns speech into text; the platform reaches the stack's made-up one. */
const SPEECH = { slug: 'speech', name: 'Our speech service', presetId: 'openai', providerType: 'pi', workspaceScope: 'all' } as const
const shareSpeech = (org: TestOrg) => asOwner(org, (client) => client.call('ai.connections.create', { params: { orgId: org.id }, body: { ...SPEECH, apiKey: `made-up-${org.slug}` } }))

const mic = (page: Page) => page.locator('[data-dictation-mic]')
const bar = (page: Page) => page.locator('[data-dictation-bar]')
const stop = (page: Page) => page.locator('[data-dictation-stop]')
const language = (page: Page) => bar(page).getByRole('combobox', { name: en('dictation.language') })
const isListening = (page: Page) => expect(bar(page)).toHaveAttribute('data-dictation-bar', 'listening', { timeout: 30_000 })
const shot = async (page: Page, name: string) => {
  await animationsDone(page)
  await page.screenshot({ path: test.info().outputPath(`${name}.png`) })
}

const quickChat = (page: Page) => page.locator('[data-direct-chat]').getByRole('textbox')
async function openQuickChat(page: Page, slug: string): Promise<void> {
  await page.goto(`/o/${slug}/agents/open`)
  await expect(quickChat(page)).toBeFocused({ timeout: 30_000 })
}

/** What the page sent to be turned into text. */
function piecesSent(page: Page): Array<{ language: string; connection?: string; keys: string[]; words: string[] }> {
  const sent: ReturnType<typeof piecesSent> = []
  page.on('request', (request) => {
    if (request.method() !== 'POST' || !/\/api\/v1\/orgs\/[^/]+\/dictation$/.test(new URL(request.url()).pathname)) return
    const body = request.postDataJSON() as { audio: string; language: string; connection?: string }
    const wav = Buffer.from(body.audio, 'base64')
    const samples = Float32Array.from(new Int16Array(wav.buffer.slice(wav.byteOffset + 44, wav.byteOffset + wav.length)), (value) => value / 32_768)
    sent.push({ language: body.language, connection: body.connection, keys: Object.keys(body).sort(), words: hearTones(samples, 16_000).map(({ word }) => word) })
  })
  return sent
}

/** The page of the speech model hears tones, as the stack's speech service does. Its messages are those of the real one. */
async function madeUpModel(page: Page): Promise<string[]> {
  const heard: string[] = []
  await page.exposeFunction('hearInTones', (base64: string) => {
    const bytes = Buffer.from(base64, 'base64')
    const words = hearTones(new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)), 16_000)
    heard.push(words.map(({ word }) => word).join(' '))
    return { text: words.map(({ word }) => word).join(' '), language: words.find((word) => word.language)?.language ?? null }
  })
  await page.route('**/dictation/models/*?*', (route) => route.fulfill({ json: { state: 'ready', copiedBytes: 1, totalBytes: 1 } }))
  await page.route('**/dictation-engine.js', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `addEventListener('message', (event) => {
      const port = event.ports[0]
      port.onmessage = async ({ data: { id, type, request } }) => {
        if (type === 'load') {
          port.postMessage({ id, type: 'progress', loaded: 40, total: 80 })
          const kept = await caches.open('nexgile-dictation-models')
          await Promise.all(Object.keys(request.addresses).map((sum) => kept.put('https://dictation-model.invalid/' + sum, new Response('made up'))))
          return port.postMessage({ id, type: 'done' })
        }
        const bytes = new Uint8Array(request.samples.buffer, request.samples.byteOffset, request.samples.byteLength)
        let text = ''
        for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768))
        port.postMessage({ id, type: 'heard', ...(await window.hearInTones(btoa(text))) })
      }
    })`,
  }))
  return heard
}

test('the quick chat: words appear while somebody speaks, a pause does not end it, and one sees the language, who turns it into text, and what is sent', async ({ page, org, fakeModel }) => {
  test.setTimeout(120_000)
  await switchOn(org.slug)
  await shareModel(org, fakeModel)
  await shareSpeech(org)
  await madeUpMicrophone(page)
  const sent = piecesSent(page)
  await openQuickChat(page, org.slug)
  await page.keyboard.type('Note:')
  await mic(page).click()
  await isListening(page)
  await expect(bar(page)).toContainText(en('dictation.note.connection', { name: SPEECH.name }))

  // Words that may still change stand behind the text and are no part of it; then they are written, and it goes on listening
  const talk = speak(page, [...CHANGE, 8, 9, 10, 11, 0, 1, 2, 3] as unknown as MadeUpSentence, START)
  await expect(quickChat(page)).toHaveAttribute('data-pending', /Bitte ändere/, { timeout: 15_000 })
  await expect(quickChat(page)).toHaveText('Note:')
  await shot(page, 'while-speaking')
  await talk
  await expect(quickChat(page)).toHaveText(`Note: ${textOf(CHANGE)} und starte danach Tests Bitte ändere die Rundung ${textOf(START)}`)
  await isListening(page)
  await expect(quickChat(page)).toBeFocused()
  // The language was found
  await expect(bar(page)).toContainText('Deutsch')
  await expect(page.locator('[data-dictation-by-itself]')).toBeVisible()
  await expectNoSeriousViolations(page, { include: '[data-message-box]' })

  // Another one is chosen; words are typed between two sentences, and the next ones go where the caret is
  await language(page).selectOption('fr')
  await expect(page.locator('[data-dictation-by-itself]')).toHaveCount(0)
  await quickChat(page).click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Delete')
  await page.keyboard.type('Bonjour. Merci')
  for (let i = 0; i < ' Merci'.length; i++) await page.keyboard.press('ArrowLeft')
  await speak(page, ['fr', 0, 1, 2, 5, 6])
  await expect(quickChat(page)).toHaveText('Bonjour. Regarde le fichier cette erreur Merci')
  expect(sent.at(-1)!.language).toBe('fr')
  for (const piece of sent) expect(piece.keys, 'nothing else goes with the sound').toEqual(['audio', 'connection', 'language'])
  expect(new Set(sent.map(({ connection }) => connection))).toEqual(new Set([SPEECH.slug]))

  // Enter ends it, and sends nothing that was not read; the choice of the language stays for the next time
  await page.keyboard.press('Enter')
  await expect(bar(page)).toHaveCount(0)
  await expect(quickChat(page)).toHaveText('Bonjour. Regarde le fichier cette erreur. Merci')
  await page.reload()
  await expect(quickChat(page)).toBeFocused({ timeout: 30_000 })
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Delete')
  await page.keyboard.press('ControlOrMeta+Shift+Space')
  await isListening(page)
  await expect(language(page)).toHaveValue('fr')

  // Send waits for the last words
  await language(page).selectOption('auto')
  await speak(page, ['en', 0, 1, 2, 3])
  await page.locator('[data-dictation-send]').click()
  await expect(bar(page)).toHaveCount(0)
  await expect(page.locator('[data-direct-chat]').getByText('Please fix the rounding', { exact: true }).first()).toBeVisible({ timeout: 15_000 })
  await expect(quickChat(page)).toHaveText('')
})

test('only in the browser: the owner chooses it, a model is fetched when somebody says so and its size is known before, and no sound leaves the computer', async ({ page, org, browserName, consoleGuard, cspGuard }) => {
  test.setTimeout(120_000)
  consoleGuard.allow(/409 \(Conflict\)/)
  if (browserName === 'webkit') {
    // A screenshot (`shot`) puts a style of its own into every frame here, and the one of the engine takes none
    cspGuard.allow('style-src-elem inline')
    consoleGuard.allow(/^Refused to apply a stylesheet because/)
  }
  await switchOn(org.slug)
  await shareSpeech(org)
  await madeUpMicrophone(page)
  const heard = await madeUpModel(page)

  // Settings, AI
  await page.goto(`/o/${org.slug}/settings/ai`)
  const card = page.locator('section', { has: page.locator('#settings-ai-dictation') }).last()
  await expect(card.locator('[data-dictation-place]')).toHaveAttribute('data-dictation-place', 'any', { timeout: 30_000 })
  await card.scrollIntoViewIfNeeded()
  await card.locator('[data-choice="dictation:connection"]').check()
  await expect(card.locator('[data-dictation-connection]')).toHaveValue(SPEECH.slug)
  await expectNoSeriousViolations(page, { include: 'section:has(#settings-ai-dictation)' })
  await shot(page, 'settings')
  await card.locator('[data-choice="dictation:browser"]').check()
  // Somebody else was quicker: their choice is told, and what was chosen here stays
  const params = { orgId: org.id }
  await asOwner(org, async (client) => client.call('ai.dictation.put', { params, body: { expectedVersion: (await client.call('ai.dictation.get', { params })).version, place: { kind: 'connection', connection: SPEECH.slug } } }))
  await card.getByRole('button', { name: en('common.save'), exact: true }).click()
  await card.locator('[data-dictation-conflict]').getByRole('button', { name: en('web.settings.ai.reload') }).click()
  await expect(card.locator('[data-dictation-conflict]')).toHaveCount(0)
  await expect(card.locator('[data-choice="dictation:browser"]')).toBeChecked()
  await card.getByRole('button', { name: en('common.save'), exact: true }).click()
  await expect(card.locator('[data-dictation-saved]')).toBeVisible()

  // The chat: why, and what it costs, before anything is fetched
  const outside: string[] = []
  let bytesOut = 0
  page.on('request', (request) => {
    if (new URL(request.url()).origin !== new URL(page.url()).origin) outside.push(request.url())
    bytesOut += request.postDataBuffer()?.length ?? 0
    if (request.url().endsWith('/dictation')) outside.push(request.url())
  })
  const engine: string[] = []
  page.on('request', (request) => { if (/dictation-engine|\/dictation\/models\//.test(request.url())) engine.push(request.url()) })
  await openQuickChat(page, org.slug)
  await mic(page).click()
  const question = page.locator('[data-dictation-model]')
  await expect(question).toContainText(en('dictation.model.whyBrowser'))
  await expect(question.getByRole('radio')).toHaveCount(2)
  await expect(question.getByRole('radio').first()).toBeChecked()
  await expect(page.locator('[data-dictation-fetch]')).toHaveText(en('dictation.model.fetch', { size: 80 }))
  await question.getByRole('radio').last().check()
  await expect(page.locator('[data-dictation-fetch]')).toHaveText(en('dictation.model.fetch', { size: 252 }))
  await question.getByRole('radio').first().check()
  expect(engine, 'nothing is fetched before somebody says so').toEqual([])
  expect(await timesAsked(page), 'and the microphone is off').toBe(0)
  await expectNoSeriousViolations(page, { include: '[data-message-box]' })
  await shot(page, 'which-model')
  // in a low window the question is higher than the box of the message may be: it scrolls, and its buttons stay in sight
  const usual = page.viewportSize()!
  await page.setViewportSize({ width: 844, height: 390 })
  await expect(page.locator('[data-dictation-fetch]')).toBeInViewport({ ratio: 1 })
  await question.getByRole('radio').last().scrollIntoViewIfNeeded()
  await expect(question.getByRole('radio').last()).toBeInViewport()
  // whoever presses the microphone in such a window sees that it asks: the question opens below the window, and comes into it
  await question.getByRole('button', { name: en('dictation.cancel'), exact: true }).click()
  await expect(question).toHaveCount(0)
  await mic(page).click()
  await expect(question.getByRole('heading')).toBeInViewport({ ratio: 1 })
  await expect(page.locator('[data-dictation-fetch]')).toBeInViewport({ ratio: 1 })
  await shot(page, 'which-model-low')
  await page.setViewportSize(usual)
  await page.locator('[data-dictation-fetch]').click()
  await isListening(page)
  await expect(bar(page)).toContainText(en('dictation.note.here'))
  bytesOut = 0
  await speak(page, CHANGE, START)
  await expect(quickChat(page)).toHaveText(textOf(CHANGE, START))
  expect(heard.length, 'the model of the browser heard it').toBeGreaterThan(1)
  expect(outside).toEqual([])
  expect(bytesOut, 'a second of sound has 32,000 bytes').toBeLessThan(5_000)
  await stop(page).click()
  await expect(bar(page)).toHaveCount(0)

  // Two languages in one text
  await mic(page).click()
  await isListening(page)
  await speak(page, ['es', 0, 1, 2], ['ja', 0, 1, 2])
  await expect(quickChat(page)).toContainText('Mira el archivo この コードを 見て')

  await stop(page).click()
  await expect(bar(page)).toHaveCount(0)

  // On a phone: nothing is cut off
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 })
    if (width === 390) await mic(page).click()
    await isListening(page)
    await expect(stop(page)).toBeInViewport()
    await expect(page.locator('[data-dictation-send]')).toBeInViewport()
    expect(await sideways(page), `${width} px`).toEqual([])
    await shot(page, `phone-${width}`)
  }
})

test('trouble: a refused, missing and removed microphone; a service that goes away while somebody talks; nothing that was said is lost', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/ERR_CONNECTION_REFUSED/)
  test.setTimeout(150_000)
  await switchOn(org.slug)
  await shareSpeech(org)
  await madeUpMicrophone(page)
  await openQuickChat(page, org.slug)
  const ended = page.locator('[data-dictation-ended]')
  for (const [refusal, words] of [['NotAllowedError', 'dictation.problem.denied'], ['NotFoundError', 'dictation.problem.missing'], ['NotReadableError', 'dictation.problem.busy']] as const) {
    await refuse(page, refusal)
    await mic(page).click()
    await expect(ended).toContainText(en(words))
    await expect(bar(page)).toHaveCount(0)
  }
  await refuse(page, '')
  // The browser does not begin with the sound: it is said after ten seconds, and whoever stops before does not leave the microphone on either
  await sleeps(page, true)
  await mic(page).click()
  await expect(bar(page)).toHaveAttribute('data-dictation-bar', 'starting')
  await expect.poll(() => isMicrophoneOpen(page)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(bar(page)).toHaveCount(0)
  await expect.poll(() => isMicrophoneOpen(page)).toBe(false)
  await mic(page).click()
  await expect(ended).toContainText(en('dictation.problem.asleep'), { timeout: 20_000 })
  expect(await isMicrophoneOpen(page)).toBe(false)
  await sleeps(page, false)
  await mic(page).click()
  await isListening(page)
  await expect(ended).toHaveCount(0)

  // It is pulled out: the words until then are written
  await speak(page, START)
  await unplug(page)
  await expect(ended).toContainText(en('dictation.problem.gone'))
  await expect(quickChat(page)).toHaveText(textOf(START))
  await ended.getByRole('button', { name: en('common.close') }).click()
  await expect(ended).toHaveCount(0)

  // The service goes away after some sentences. One can speak on; after it is back each word is there once, in its place
  await quickChat(page).click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Delete')
  await mic(page).click()
  await isListening(page)
  await speak(page, CHANGE)
  await expect(quickChat(page)).toHaveText(textOf(CHANGE))
  await page.route('**/dictation', (route) => route.abort('connectionrefused'))
  await speak(page, START, AGAIN)
  const problem = page.locator('[data-dictation-problem]')
  await expect(problem).toBeVisible({ timeout: 30_000 })
  await expect(problem).toContainText(en('dictation.problem.kept'))
  await expect(problem.getByRole('button', { name: en('dictation.useHereSize', { size: 80 }) })).toBeVisible()
  await expectNoSeriousViolations(page, { include: '[data-message-box]' })
  await shot(page, 'service-away')
  await isListening(page)
  await expect(quickChat(page)).toHaveText(textOf(CHANGE))
  await page.unroute('**/dictation')
  await speak(page, CHANGE)
  await problem.getByRole('button', { name: en('dictation.tryAgain'), exact: true }).click()
  await expect(problem).toHaveCount(0)
  await expect(quickChat(page)).toHaveText(`${textOf(CHANGE, START, AGAIN)} ${textOf(CHANGE)}`)

  // Three answers at the same moment, the last piece first: each word once, in the order in which it was said
  const held: Array<() => void> = []
  await page.route('**/dictation', async (route) => {
    const answer = await route.fetch()
    await new Promise<void>((resolve) => held.push(resolve))
    await route.fulfill({ response: answer })
  })
  await quickChat(page).click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Delete')
  await speak(page, START, CHANGE)
  await expect.poll(() => held.length, 'both pieces are asked for').toBeGreaterThanOrEqual(2)
  for (const release of held.reverse()) release()
  await expect(quickChat(page)).toHaveText(textOf(START, CHANGE))
  await page.unroute('**/dictation')

  // Esc drops what is not written yet, and only this
  const before = await quickChat(page).innerText()
  const talk = speak(page, START)
  await quickChat(page).press('Escape')
  await expect(bar(page)).toHaveCount(0)
  await talk
  await holds(() => quickChat(page).innerText(), before, 1_500, 'the text after Esc')
})

test('while the switch is off: the microphone of before in the message box, none anywhere else, and no setting', async ({ page, org }) => {
  await setFlag('cloud.dictation_languages', '--deny-org', org.slug)
  await shareSpeech(org)
  await openQuickChat(page, org.slug)
  await page.keyboard.press('ControlOrMeta+Shift+Space')
  await expect(mic(page)).toHaveCount(0)
  await expect(bar(page)).toHaveCount(0)
  await page.goto(`/o/${org.slug}/settings/ai`)
  await expect(page.locator('#settings-ai-model-words')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('#settings-ai-dictation')).toHaveCount(0)
})

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const asOrg = (team: SpecsTeam) => ({ id: team.orgId, slug: team.orgSlug, owner: { email: team.owner.email } }) as unknown as TestOrg

specs('every long field: a document that people write together, a comment and a form in a dialog, also with the keyboard alone', async ({ browser, specsTeam }) => {
  specs.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  await switchOn(team.orgSlug)
  await clientOf(team).call('ai.connections.create', { params: { orgId: team.orgId }, body: { ...SPEECH, apiKey: `made-up-${team.orgSlug}` } })
  const target = await editorSpec(team, { [EDITOR]: 'editor', [VIEWER]: 'viewer' })
  await seedDocument(team, target.documents.requirements!, '# Requirements Document\n\nWHEN five sign-ins fail THEN the system SHALL lock the account\n\nMore words here.\n')
  const { page } = team.people[EDITOR]!
  await madeUpMicrophone(page)
  await page.reload()
  await openDocument(page, team, target, 'requirements')

  // The document: the microphone stands beside the line that is written
  const line = editorContent(page).locator('p').last()
  await line.click()
  await expect(mic(page)).toBeVisible()
  await expect.poll(async () => Math.abs((await mic(page).boundingBox())!.y - (await line.boundingBox())!.y)).toBeLessThan(20)
  await page.keyboard.press('End')
  await page.keyboard.press('ControlOrMeta+Shift+Space')
  await isListening(page)
  await speak(page, CHANGE, START)
  await expect(editorContent(page)).toContainText(`More words here. ${textOf(CHANGE, START)}`)
  await shot(page, 'document')
  await page.keyboard.press('ControlOrMeta+Shift+Space')
  await expect(bar(page)).toHaveCount(0)
  await expect(editorContent(page)).toBeFocused()
  // Another person has the words too
  await untilStored(team, target.documents.requirements!, (markdown) => markdown.includes(textOf(CHANGE, START)), 'the dictated words')

  // A comment
  await selectText(page, 'five sign-ins')
  await page.keyboard.press('Control+Alt+KeyM')
  const comment = page.locator('[data-comment-input]')
  await expect(comment).toBeFocused()
  await mic(page).click()
  await isListening(page)
  const words = speak(page, [...CHANGE, 8, 9, 10, 11, 0, 1, 2, 3] as unknown as MadeUpSentence)
  await expect(page.locator('[data-dictation-pending]')).toContainText('Bitte ändere', { timeout: 15_000 })
  await words
  await expect(comment).toHaveValue(/^Bitte ändere die Rundung in total Punkt TS und starte/)
  // Tab goes into the bar and back, Esc ends the dictation and not the comment
  await page.keyboard.press('Tab')
  await expect(language(page)).toBeFocused()
  await expectNoSeriousViolations(page, { include: '[data-dictation-field]' })
  await shot(page, 'comment')
  await page.keyboard.press('Shift+Tab')
  await expect(comment).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(bar(page)).toHaveCount(0)
  await expect(comment).toBeFocused()
  await expect(comment).toHaveValue(/Bitte ändere/)

  // A dialog of the page: neither a press on the microphone nor Esc closes it
  await page.goto(`${specsPaths.project(team.orgSlug, target.project.key)}/requirements`)
  await page.locator('[data-new-spec]').filter({ visible: true }).first().click()
  await page.locator('[data-more-choices]').click()
  const dialog = page.locator('[data-settings-dialog="new-spec"]')
  const purpose = dialog.locator('textarea').first()
  await purpose.click()
  await mic(page).click()
  await isListening(page)
  await speak(page, START)
  await expect(purpose).toHaveValue(textOf(START))
  await shot(page, 'dialog')
  await page.keyboard.press('Escape')
  await expect(bar(page)).toHaveCount(0)
  await expect(dialog).toBeVisible()

  // Who only reads sends no sound to a connection: the browser is offered, and why
  const viewer = team.people[VIEWER]!.page
  await madeUpMicrophone(viewer)
  const sent = piecesSent(viewer)
  await viewer.reload()
  await openDocument(viewer, team, target, 'requirements')
  await selectText(viewer, 'five sign-ins')
  await runSelectionAction(viewer, 'agent.add-to-chat')
  await viewer.locator('[data-agent-drawer] [data-chat-question]').click()
  await mic(viewer).click()
  await expect(viewer.locator('[data-dictation-model]')).toContainText(en('dictation.model.whyReads'))
  expect(sent).toEqual([])
})

test.describe('in a workspace', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank')
    await deleteWorkspaces(org)
  })

  test('names of the project are written right, words of a chat that was left go into that chat, and the choice of the organisation holds', async ({ page, org, fakeGithub, fakeModel }) => {
    test.setTimeout(300_000)
    await switchOn(org.slug)
    const { repositories } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
    await fakeGithub.pushCommit(repositories[0]!.fullName, { 'src/total.ts': 'export function applyVoucher(total: number) {\n  return total\n}\n' }, 'Totals')
    const workspace = await createSettledWorkspace(org, { name: 'hello-world', repositoryIds: [repositories[0]!.id] })
    await madeUpMicrophone(page)
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(`/o/${org.slug}/agents/w/${workspace.id}`)
    await trustAndOpen(page, fakeModel)
    const composer = page.locator('[data-composer-content] [contenteditable="true"]').first()
    const openChat = () => new URL(page.url()).searchParams.get('route')
    const newChat = async () => {
      const before = openChat()
      await page.keyboard.press('Alt+n')
      await expect.poll(openChat, { timeout: 30_000 }).not.toBe(before)
      await expect(composer).toBeFocused({ timeout: 30_000 })
      return openChat()!
    }
    const first = await newChat()
    await mic(page).click()
    await isListening(page)
    await speak(page, CHANGE, START)
    await expect(composer).toHaveText('Bitte ändere die Rundung in total.ts und starte danach Tests')
    await expect.poll(() => page.evaluate(() => [...(CSS.highlights.get('dictated-names') ?? [])].map(String))).toEqual(['total.ts'])
    // It is seen, too: without the mark the box looks different
    const marked = await composer.screenshot({ caret: 'hide' })
    await page.evaluate(() => {
      const names = CSS.highlights.get('dictated-names')!
      CSS.highlights.delete('dictated-names')
      Object.assign(window, { names })
    })
    expect((await composer.screenshot({ caret: 'hide' })).equals(marked)).toBe(false)
    await page.evaluate(() => { CSS.highlights.set('dictated-names', (window as unknown as { names: Highlight }).names) })
    expect((await composer.screenshot({ caret: 'hide' })).equals(marked)).toBe(true)
    await shot(page, 'names')

    // Another chat is opened while the last words are on their way
    const talk = speak(page, AGAIN)
    await talk.catch(() => {})
    const second = await newChat()
    await expect(composer).toHaveText('')
    await expect(bar(page)).toHaveCount(0)
    await page.goBack()
    await expect.poll(openChat).toBe(first)
    await expect(composer).toHaveText('Bitte ändere die Rundung in total.ts und starte danach Tests noch einmal.')
    expect(second).not.toBe(first)

    // Only the browser from now on, for the connection of this workspace too
    const params = { orgId: org.id }
    await asOwner(org, (client) => client.call('ai.dictation.put', { params, body: { expectedVersion: 0, place: { kind: 'browser' } } }))
    await mic(page).click()
    await expect(page.locator('[data-dictation-model]')).toContainText(en('dictation.model.whyBrowser'))
  })
})
