/**
 * LST (epic #2305 of #2293): every page of Cowork, the settings and the account in an organisation that is full, with names as people give them: long ones,
 * one long word, letters of other scripts, signs that mean something in HTML (`support/full-org.ts`). `every-page.e2e.ts` opens the same pages with
 * next to nothing on them. Here nothing may be cut without a way to read it, break inside a usual word, stand on top of something else or run out of
 * the window, no two controls may have one name, and no request may be refused.
 */
import type { Page } from '@playwright/test'
import { everyPartOf } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { account, areas, settings } from './support/every-place.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { fillOrg } from './support/full-org.ts'
import { hasLoaded, layoutProblems } from './support/layout.ts'
import { setLetters } from './support/letters.ts'
import { freshOwner } from './support/notifications.ts'
import { onPhone } from './support/phone.ts'
import { sameNames } from './support/same-names.ts'
import { sideways } from './support/sideways.ts'

const HALVES = [['Cowork and the account', () => [...areas(), ...account()]], ['the settings', settings]] as const
const LOOKS = [
  { at: 'at a desk', isPhone: false, sizes: [[1440, 900], [1024, 900], [768, 900]] },
  { at: 'on a phone', isPhone: true, sizes: [[390, 844], [320, 640]] },
] as const

test.use({ orgOwner: freshOwner('full') })
test.describe.configure({ mode: 'parallel' })

let changed: TestOrg | null = null
test.afterEach(async () => {
  if (changed) await everyPartOf(changed, 'asBefore')
  changed = null
})

/** What does not fit, but for an example in a field, which may end before its end, and a word that is longer than a narrow column, a path or an address. */
async function doesNotFit(page: Page): Promise<string[]> {
  const found = await layoutProblems(page, '[role="textbox"] + div')
  return found.flatMap(({ kind, text, where }) => {
    const [word = '', all = ''] = text.split(' in ', 2)
    return kind === 'cut hint' || (kind === 'broken word' && (word.length > 18 || /[_/@-]/.test(all))) ? [] : [`${kind}: ${text} (${where})`]
  })
}

for (const { at, isPhone, sizes } of LOOKS) {
  test.describe(() => {
    test.use({ viewport: { width: sizes[0][0], height: sizes[0][1] }, hasTouch: isPhone })
    for (const [half, placesOf] of HALVES) {
      test(`every page of ${half} holds with much on it ${at} @slow`, async ({ page, org, browserName, consoleGuard }) => {
        test.skip(browserName !== 'chromium', 'only Chromium has a size of letters for a test')
        test.setTimeout(900_000)
        consoleGuard.allow(/Failed to load resource/)
        changed = org
        await everyPartOf(org, 'on')
        await page.goto('/account')
        expect((await fillOrg(page, org)).missing, 'what could not be put into the organisation').toEqual([])
        const wrong: string[] = []
        let now = ''
        page.on('response', (one) => { if (one.status() === 400 || one.status() >= 500) wrong.push(`${now}: ${one.status()} for ${one.request().method()} ${new URL(one.url()).pathname}`) })
        const only = process.env.NEXGILE_WALK_ONLY?.split(',')
        for (const { name, address } of placesOf()) {
          if (only && !only.includes(name)) continue
          now = name
          const say = (how: string, all: readonly string[]) => wrong.push(...all.map((what) => `${name} ${how}: ${what}`))
          await page.setViewportSize({ width: sizes[0][0], height: sizes[0][1] })
          await page.goto(address.replace(':orgSlug', org.slug))
          await expect(page.locator('main :is(h1, h2), [data-composer-mode]').filter({ visible: true }).first(), name).toBeVisible({ timeout: 90_000 })
          await hasLoaded(page)
          await expectNoSeriousViolations(page).catch((error: Error) => say('for everybody', [error.message.slice(0, 500)]))
          say('one name for several', await sameNames(page))
          for (const [width, height] of sizes) {
            await page.setViewportSize({ width, height })
            say(`at ${width}`, [...(await sideways(page)), ...(await doesNotFit(page))])
            if (!isPhone) continue
            const { wide, small } = await onPhone(page)
            say(`at ${width}`, [...wide.map((one) => `too wide: ${one}`), ...small.map((one) => `too small: ${one}`)])
          }
          await setLetters(page, 32)
          await page.setViewportSize(isPhone ? { width: 390, height: 844 } : { width: 1280, height: 900 })
          say('with letters of twice the size', [...(await sideways(page)), ...(await doesNotFit(page))])
          await setLetters(page, 16)
        }
        expect(wrong).toEqual([])
      })
    }
  })
}
