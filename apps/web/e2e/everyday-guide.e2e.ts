/** The settings pages about phone, voice and languages open the guide for administrators at their part (#2304). */
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { en } from './support/session-checks.ts'

const PARTS = [
  { flag: 'cloud.push', path: 'general', card: '[aria-labelledby="settings-general-push"]', heading: 'Messages on phones' },
  { flag: 'cloud.dictation_languages', path: 'ai', card: '[aria-labelledby="settings-ai-dictation"]', heading: 'Dictation' },
  { flag: 'cloud.voice_talk', path: 'ai', card: '[aria-labelledby="settings-ai-talk"]', heading: 'Talking with the agent' },
  { flag: 'cloud.languages', path: 'languages', card: 'main', heading: 'The language of the app' },
]

test.beforeEach(async ({ org }) => {
  test.skip(!!STAGING_DIR(), 'it changes switches, which the staging run may not')
  for (const { flag } of PARTS) await setFlag(flag, '--enabled', 'true', '--allow-org', org.slug)
})
test.afterEach(async ({ org }) => {
  for (const { flag } of PARTS) await setFlag(flag, '--remove-allow-org', org.slug)
})

test('an Owner finds from each page what it does, what it costs and who sees what', async ({ page, org }) => {
  await signInAs(page, org.owner.email, '/unsubscribe')
  for (const { path, card, heading } of PARTS) {
    await page.goto(`/o/${org.slug}/settings/${path}`)
    const link = page.locator(card).getByRole('link', { name: en('web.settings.connections.guideOpen') })
    await link.scrollIntoViewIfNeeded()
    const opened = page.context().waitForEvent('page')
    await link.click()
    const guide = await opened
    await expect(guide.getByRole('heading', { name: heading, exact: true })).toBeInViewport()
    if (path === 'general') await expectNoSeriousViolations(guide)
    if (process.env.SHOTS) await guide.screenshot({ path: `${process.env.SHOTS}/guide-${heading}.png` })
    await guide.close()
  }
})
