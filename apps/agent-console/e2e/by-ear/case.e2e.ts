/** A whole case for a person who only hears it: from the link in the email over the sign-in to the decision, with nothing but Tab and Enter. */
import type { Browser } from '@playwright/test'
import { type Bench, expect, test } from '../support/bench.ts'
import { isHeardInOrder } from '../support/heard.ts'
import { settled } from '../support/settled.ts'
import { heardFirst, said, saidSince } from './said.ts'

/** Olivia has been here before, and has the role that is asked. */
async function roleOfOlivia(bench: Bench, browser: Browser): Promise<string> {
  const context = await browser.newContext()
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/finance/overview`)
  await page.getByRole('link', { name: 'Sign in' }).click()
  await page.getByRole('button', { name: /Olivia Owner/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Finance' })).toBeVisible()
  const { id } = await (await page.request.get(`${bench.address}/api/v1/me`)).json()
  await context.close()
  const role = `lead-${crypto.randomUUID().slice(0, 8)}`
  await bench.tell('role', { area: 'finance', person: id, role })
  return role
}

const LANGUAGES = {
  'en-GB': {
    signIn: /Sign in link\.$/,
    skip: /Go to the content push button/,
    yes: [/Your decision/, /^Book the refund: EUR 800\.00 push button/, /^Book the refund: EUR 800\.00 This cannot be undone\. A decision cannot be taken back\./],
    done: /^You said yes to “Book the refund: EUR 800\.00”\. Nothing else waits for you\./,
  },
  'de-DE': {
    signIn: /Anmelden link\.$/,
    skip: /Zum Inhalt push button/,
    yes: [/Ihre Entscheidung/, /^Book the refund: 800,00 EUR push button/, /^Book the refund: 800,00 EUR Das lässt sich nicht rückgängig machen\. Eine Entscheidung lässt sich nicht zurücknehmen\./],
    done: /^Sie haben „Book the refund: 800,00 EUR“ zugestimmt\. Sonst wartet nichts auf Sie\./,
  },
}

for (const [locale, { signIn, skip, yes, done }] of Object.entries(LANGUAGES)) {
  test(`a whole case, in ${locale}`, async ({ bench, browser }) => {
    const role = await roleOfOlivia(bench, browser)
    const caseKey = `INV-${crypto.randomUUID().slice(0, 8)}`
    const { id } = await bench.tell('ask', { role, hours: 20, caseKey })
    const context = await browser.newContext({ locale })
    const { page } = await heardFirst(async () => {
      const page = await context.newPage()
      await page.goto(`${bench.address}/areas/finance/inbox/${id}`)
      return { page }
    })
    /** One key, and all that the person hears before the next one. */
    const press = async (key: 'Tab' | 'Enter', hears: readonly RegExp[]): Promise<void> => {
      await saidSince(0)
      const from = said().length
      await page.keyboard.press(key)
      const isHeard = expect.poll(() => isHeardInOrder(said().slice(from), hears), { timeout: 15_000 }).toBe(true)
      await isHeard.catch(() => {})
      const all = await saidSince(from)
      // for whoever wants to know how the page sounds
      console.log(`${locale}, ${key}: ${all.join(' | ')}`)
      expect(isHeardInOrder(all, hears), `${hears.join(' ')} in: ${all.join(' | ')}`).toBe(true)
    }
    await press('Tab', [signIn])
    await press('Enter', [/Development sign-in/])
    await press('Tab', [/Olivia Owner owner@acme\.test push button/])
    await press('Enter', [/Finished loading .*Nexgile Console/])
    await settled(page)
    // the browser has loaded the page anew, so its keyboard begins at the top
    await press('Tab', [skip])
    await press('Enter', [/main content/])
    await press('Tab', [new RegExp(`${caseKey} link`)])
    await press('Tab', yes)
    await press('Enter', [done])
    await context.close()
  })
}
