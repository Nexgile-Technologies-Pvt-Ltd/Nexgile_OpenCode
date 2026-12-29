/**
 * The walk of "Studio without gaps" (FIN-1, #2087): the IT service of a company gives its people an agent that answers from its own guides, opens tickets and orders devices, on their page
 * and in Teams. Everything is done on the pages of the Console, by the people whose work it is.
 *
 * It begins with the signed release: how the ready project "Help desk to talk with" becomes one in Studio is in `walk-help-desk.e2e.ts` of `apps/web/e2e/studio`. Microsoft, the help site, the service desk and
 * the model are made up (`infra/acceptance/help-desk.ts`); the Runtime is the real program with a database of its own.
 *
 *   bun run test:e2e -- e2e/walk-help-desk.e2e.ts          in apps/agent-console, after `bun run build`
 */
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Company, expect, REPOSITORY, test } from './support/company.ts'
import { AREA, main, PHONE, walkHelpDesk, WORDS } from './support/help-desk.ts'
import { settled } from './support/settled.ts'

test.use({ actionTimeout: 20_000, navigationTimeout: 30_000, helpDesk: true })

for (const way of ['on a phone', 'in German, with the keyboard alone, on a slow line'] as const)
  test(`an IT service gives its people a help desk to talk with, ${way}`, async ({ browser, company, step }) => {
    test.setTimeout(8 * 60_000)
    const isPhone = way === 'on a phone'
    company.isSlow = !isPhone
    const release = await step('An engineer', 'tests the package of the ready project and signs it', () => signed(company))
    await step('Olivia, administrator', 'trusts the key and starts the Runtime', () => company.tell('start', { publicKey: readFileSync(join(company.world.folder, 'engineer.pem.pub'), 'utf8') }))
    const [olivia, adam] = await step('Olivia and Adam', 'sign in', async () => [await company.signIn(browser, 'Olivia Owner'), await company.signIn(browser, 'Adam Admin')] as const)
    const mia = await step('Mia, employee', 'signs in, and there is no agent for them yet', async () => {
      const person = await company.signIn(browser, 'Mia Member', isPhone ? PHONE : { locale: 'de-DE' })
      await expect(person.page.getByRole('heading', { level: 1, name: WORDS[isPhone ? 'en' : 'de'].nobody })).toBeVisible()
      return person
    })
    await step('Adam, administrator', 'installs the release from a file', async () => {
      const { page } = adam
      await page.goto(`${company.world.address}${AREA}/releases`)
      const install = main(page).getByRole('region', { name: 'Install a release from a file' })
      await install.getByLabel('A signed release, such as').setInputFiles(release)
      await settled(page)
      await install.getByRole('button', { name: 'Install' }).click()
      await install.getByRole('link', { name: 'See what is different, and activate it' }).click()
      await expect(main(page).getByRole('heading', { level: 1 })).toContainText('1.0.0')
    })
    await walkHelpDesk({ company, step, people: { olivia, adam, mia }, isPhone })
  })

/** The release of the ready project, tested and signed with a key of an engineer, as `nexgile-agents` makes one. */
async function signed(company: Company): Promise<string> {
  const { world } = company
  const folder = join(world.folder, 'help-desk')
  mkdirSync(folder)
  cpSync(join(REPOSITORY, 'packages/agent-spec/ready/help-desk'), folder, { recursive: true })
  const ok = async (args: string[], env: Record<string, string> = {}): Promise<string> => {
    const { exit, said: words } = await company.command(args, folder, env)
    expect(exit, words).toBe(0)
    return words
  }
  writeFileSync(join(folder, '.nexgile-dev.yaml'), `connections:
  desk:
    kind: servicenow
    settings: { url: "${world.business}/servicely", sign_in: { basic: { user: svc.agents } } }
    secret: { env: DESK_PASSWORD }
    test: { worlds: "${world.business}/_dev/worlds", system: servicely }
models:
  connections:
    played: { kind: openai-compatible, address: "${world.model}", key: none }
  roles:
    main: { connection: played, model: scripted, prices: { input: "0", output: "0" } }
    judge: { connection: played, model: scripted-judge, prices: { input: "0", output: "0" } }
`)
  await ok(['test', '.', '--report', '../report.json', '--by', 'person:engineer@acme.test', '--database', 'TEST_DATABASE_URL', '--program', join(REPOSITORY, 'apps/agent-runtime/src/main.ts')], { ...company.testing(), DESK_PASSWORD: 'made-up-servicely-svc-password' })
  await ok(['keygen', '../engineer.pem'])
  const words = await ok(['sign', '.', '--released-by', 'person:engineer@acme.test', '--key-file', '../engineer.pem', '--report', '../report.json'])
  return join(folder, words.split('\n').find((line) => line.trim().endsWith('.release.tar.gz'))!.trim())
}
