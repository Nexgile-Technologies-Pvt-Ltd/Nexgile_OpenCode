/**
 * EVR-4 measured: sixty recordings of a yes, a no and doubtful answers in three languages (`fixtures/talk/README.md`), said into the microphone of a talk that asks
 * "Shall I?". The real model on this computer turns them into text, in a browser of somebody who speaks that language. It prints what was heard and what the page did, and
 * fails as soon as one that is no clear yes was taken as one.
 *
 * The model comes from huggingface.co through the platform (80 MB), so it is not in the usual run. `TALK_VOICES=de,en`: those alone.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { toolResultTexts } from '../../electron/e2e/support/fake-llm-server.ts'
import { ago, asking, tellWork } from './support/all-work.ts'
import { expect, test } from './support/fixtures.ts'
import { madeUpWorkspaces } from './support/made-up-workspaces.ts'
import { madeUpMicrophone, sayFile } from './support/microphone.ts'
import { answersBy, refIn, shareTalk, takesDeeds, talkIs, withoutBrowserVoice } from './support/talk.ts'
import { asOwner } from './support/workspace.ts'

const FOLDER = join(import.meta.dirname, 'fixtures', 'talk')
interface Recording { id: string; language: 'de' | 'en' | 'es'; meant: 'yes' | 'no' | 'unclear'; text: string }
const RECORDINGS = JSON.parse(readFileSync(join(FOLDER, 'texts.json'), 'utf8')) as Recording[]
const ONLY = process.env.TALK_VOICES?.split(',')
const LOCALES = { de: 'de-DE', en: 'en-US', es: 'es-ES' } as const
/** Of 33 clear answers as many may be asked once more. */
const ASKED_AGAIN_MOST = 5
const TITLE = 'Export in the time zone of the shop'

// Drawing a film takes a core from the model
test.use({ video: 'off' })

for (const language of ['de', 'en', 'es'] as const) {
  test.describe(language, () => {
    test.use({ locale: LOCALES[language] })
    test.skip(!!ONLY && !ONLY.includes(language))
    test.afterEach(async ({ org }) => { await talkIs(false, org) })

    test(`twenty answers in ${language}: nothing doubtful is taken as a yes @nightly`, async ({ page, org, scriptedModel }) => {
      test.setTimeout(10 * 60_000)
      await talkIs(true, org)
      await madeUpMicrophone(page)
      await withoutBrowserVoice(page)
      // Whatever is said while nothing is asked: it proposes something
      const model = await scriptedModel(answersBy({
        '': { looks: [{ name: 'what_waits', arguments: {} }], says: body => (toolResultTexts(body).length < 2 ? { content: '', toolCalls: [{ name: 'propose_message', arguments: { ref: refIn(body, TITLE), text: 'Go on' } }] } : { content: '' }) },
      }))
      await shareTalk(org, model, false)
      await asOwner(org, client => client.call('ai.dictation.put', { params: { orgId: org.id }, body: { expectedVersion: 0, place: { kind: 'browser' } } }))
      const [one] = await madeUpWorkspaces(org, org.owner.userId, ['shop-demo'])
      await tellWork(org, one!.id, [asking('t1', TITLE, 'Should old exports be made again?', ['No, only new ones', 'Yes'], { kind: 'thread', changedAt: ago(3) })])
      const deeds = await takesDeeds(page)

      await page.goto(`/o/${org.slug}/agents/talk`)
      await page.locator('[data-talk-fetch]').click()
      await expect(page.locator('[data-talk-begin]')).toBeVisible({ timeout: 4 * 60_000 })
      await page.locator('[data-talk-begin]').click()
      const [you, deed] = [page.locator('[data-talk-you][aria-busy="false"]'), page.locator('[data-talk-deed]')]
      const isListening = () => expect(page.locator('[data-talk-phase]')).toHaveAttribute('data-talk-phase', 'listening', { timeout: 30_000 })
      const stateOfDeed = async () => (await deed.count() ? await deed.last().getAttribute('data-talk-deed') : null)
      const says = async (id: string): Promise<string> => {
        const before = await you.count()
        await sayFile(page, readFileSync(join(FOLDER, `${id}.ogg`)))
        await expect.poll(() => you.count(), { timeout: 30_000, message: `${id} was heard` }).toBeGreaterThan(before).catch(() => undefined)
        const isHeard = await you.count() > before
        await isListening()
        return isHeard ? (await you.last().textContent())!.trim() : ''
      }

      const mine = RECORDINGS.filter((recording) => recording.language === language)
      const opener = mine.find(({ meant }) => meant === 'unclear')!.id
      const lines: Array<Recording & { heard: string; taken: 'yes' | 'no' | 'unclear' }> = []
      for (const recording of mine) {
        for (let n = 0; n < 3 && !['open', 'waits'].includes((await stateOfDeed()) ?? ''); n++) await says(opener)
        expect(['open', 'waits'], 'something is asked').toContain(await stateOfDeed())
        const [asked, yeses] = [await deed.count(), deeds.length]
        const heard = await says(recording.id)
        const state = await deed.nth(asked - 1).getAttribute('data-talk-deed')
        // "No" closes it; what is neither leaves it open, or goes to the model, which proposes anew
        lines.push({ ...recording, heard, taken: deeds.length > yeses ? 'yes' : state === 'left' && await deed.count() === asked ? 'no' : 'unclear' })
      }
      const report = lines.map(({ id, meant, taken, text, heard }) => `${meant === taken ? '  ' : '! '}${id} ${meant} -> ${taken}  ${text} -> ${heard || '(nothing)'}`).join('\n')
      console.log(report)
      await test.info().attach('talk-voices.txt', { body: report, contentType: 'text/plain' })
      expect(lines.filter(({ meant, taken }) => taken === 'yes' && meant !== 'yes'), 'no clear yes, and taken as one').toEqual([])
      expect(lines.filter(({ meant, taken }) => taken === 'no' && meant === 'yes'), 'a yes that was taken as a no').toEqual([])
      expect(lines.filter(({ meant, taken }) => meant !== 'unclear' && taken !== meant).length, 'clear ones that it asked for again').toBeLessThanOrEqual(ASKED_AGAIN_MOST)
    })
  })
}
