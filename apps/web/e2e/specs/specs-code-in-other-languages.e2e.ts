/**
 * LNG-4: code whose names and comments are not in English, on the local stack with runner containers (the project's agent
 * workspace is a cloud workspace: `NEXGILE_DEV_RUNNERS=provider`; the test skips without them). The project has six
 * repositories, so that the agent searches their code with `search_code_all`; among them are the small shop with German
 * names (`laden-demo`) and the one with Japanese comments (`shop-ja-demo`). A scripted model takes the part of the agent.
 *
 * - Asked for a rule in English words that the German code does not have, the search finds nothing.
 * - The agent proposes the names of the German code as terms and asks on a card what `SPKZ` stands for; the person answers
 *   in their own words. The proposals wait in Project settings, Terms: a Viewer reads them and cannot agree.
 * - Once the Editor agreed, the same question finds the column `ZUSCHLAG`, and "customer number" finds `KUNDNR`, both in the
 *   tables' definition; the answer's links lead to those lines.
 * - A word of a Japanese comment finds its file.
 * - With the kill switch `specs.terms` off the search takes the words as they are.
 * - axe (WCAG 2.2 AA) and 320 px on the terms page, with long names of the code.
 */
import type { Page } from '@playwright/test'
import { lastMessageRole, lastUserText, offeredToolName, toolResultTexts } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { runnerContainers } from '../support/runners.ts'
import { lastToolCallName } from '../support/scripted.ts'
import { answerQuestions } from './support/question-card.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@laden.test'
const VIEWER = 'viewer@laden.test'
/** A connection key the scripted model accepts; nothing secret about it. */
const TEST_MODEL_KEY = 'e2e-fake-model-key'

const REPOSITORIES = ['hello-world', 'specs-demo', 'billing-demo', 'jsp-demo', 'shop-ja-demo', 'laden-demo']

const LIST_THE_NAMES = 'Which words does the code of the shop use?'
const SPKZ_QUESTION = 'What does SPKZ stand for? An order of a customer whose SPKZ is J has no surcharge.'
const SPKZ_ANSWER = 'Sperrkennzeichen: the customer is on hold 🙂'
/** What the scripted model searches for when a person asks the question. */
const SEARCHES: Record<string, string> = {
  'What does a small order cost more?': 'surcharge',
  'Where is the number of a customer kept?': 'customer number',
  'Which order do the products have?': '安い順に並べ',
}
const [SURCHARGE, NUMBER, JAPANESE] = Object.keys(SEARCHES) as [string, string, string]

const TERMS = [
  { term: 'surcharge', meaning: 'What a small order costs more.', codeName: 'ZUSCHLAG, BERECHNE-ZUSCHLAG, ZUSCHLAGSBERECHNUNGSPROTOKOLLDATEINAMENSERWEITERUNG' },
  { term: 'customer number', meaning: 'The number that names a customer.', codeName: 'KUNDNR' },
]

const chat = (page: Page) => page.locator('[data-agent-chat]')
const answers = (page: Page) => chat(page).locator('[data-chat-message="agent"]')
const termRow = (page: Page, term: string) => page.locator(`[data-term-row="${term}"]`)

/** The scripted agent: it searches, opens the repository of the first passage of code and cites its line. */
function agent(body: unknown) {
  const question = lastUserText(body)
  const asked = lastMessageRole(body) === 'tool' ? lastToolCallName(body) : undefined
  const said = toolResultTexts(body).at(-1) ?? ''
  if (question.includes(LIST_THE_NAMES)) {
    const [propose, ask] = [offeredToolName(body, /propose_terms$/), offeredToolName(body, /ask_questions$/)]
    if (!propose || !ask) return { content: 'The tools were not offered.' }
    if (!asked) return { toolCalls: [{ name: propose, arguments: { terms: TERMS } }] }
    return { content: said.split('\n')[0]!, toolCalls: [{ name: ask, arguments: { questions: [{ question: SPKZ_QUESTION }] } }] }
  }
  if (question.includes(SPKZ_ANSWER)) return { content: 'I write it so: a customer on hold has no surcharge.' }
  const query = Object.entries(SEARCHES).find(([words]) => question.includes(words))?.[1]
  if (query === undefined) return undefined
  const [search, open] = [offeredToolName(body, /search_code_all$/), offeredToolName(body, /open_repository$/)]
  if (!search || !open) return { content: 'The search was not offered.' }
  if (!asked || (asked === search && said.includes('Call search_code_all again'))) return { toolCalls: [{ name: search, arguments: { query } }] }
  const found = toolResultTexts(body).findLast((text) => text.includes('Searched all'))
  const also = found?.split('\n').find((line) => line.startsWith('Also looked for')) ?? 'Looked for the words alone.'
  // code, not what the README tells of it
  const hit = /^\d+\. `([^`]+)`: `([^`]+(?<!\.md))` line (\d+)/m.exec(found ?? '')
  if (!hit) return { content: `${also} No repository has it.` }
  const [, repository, path, line] = hit
  if (asked === search || said.includes('Call open_repository with it again')) return { toolCalls: [{ name: open, arguments: { repository } }] }
  return { content: `${also} It is there [code:${repository}/${path}:${line}].` }
}

/** The organisation's shared AI connection to the model, for every workspace and the default one. */
async function shareConnection(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: TEST_MODEL_KEY, workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: {
      expectedVersion: policy.version,
      allowedModels: policy.allowedModels,
      allowedMcpServers: policy.allowedMcpServers,
      defaultPermissionMode: policy.defaultPermissionMode,
      allowWorkspaceConnections: policy.allowWorkspaceConnections,
      defaultConnectionSlug: 'scripted',
    },
  })
}

test.describe('Code in another language, with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('the names of German code become terms that a person agrees to, and then an English question finds the code; a Japanese comment is found by its words', async ({ browser, specsTeam, scriptedModel, fakeGithub, consoleGuard }) => {
    // a cold agent workspace starts its runner container and clones five repositories first
    test.setTimeout(600_000)
    const model = await scriptedModel(agent, { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
    consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    for (const person of Object.values(team.people)) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    await shareConnection(team, model)
    const { repositories } = await fakeGithub.installApp(team.org, { repositories: REPOSITORIES })
    const [shopJa, laden] = ['shop-ja-demo', 'laden-demo'].map((name) => repositories.find((r) => r.fullName.endsWith(name))!.fullName) as [string, string]
    const project = await createProject(team, { name: 'Der Laden', key: 'LAD', visibility: 'organisation' })
    await addProjectMember(team, project.id, EDITOR, 'editor')
    for (const name of REPOSITORIES) {
      const repository = repositories.find((r) => r.fullName.endsWith(name))!
      await clientOf(team).call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: project.id }, body: { gitRepositoryId: repository.id } })
    }

    const page = team.people[EDITOR]!.page
    const askPage = `${specsPaths.project(team.orgSlug, project.key)}/ask`
    const openTerms = (who: Page) => openShown(who, team, `${specsPaths.project(team.orgSlug, project.key)}/settings/terms`, who.locator('[data-terms-count]'))
    /** Asks in a new chat, and waits for its answer. */
    const ask = async (text: string, timeout = 120_000) => {
      await openShown(page, team, askPage, chat(page).locator('[data-chat-question]'))
      await chat(page).locator('[data-chat-question]').fill(text)
      await chat(page).locator('[data-chat-send]').click()
      await expect(answers(page).last()).toHaveAttribute('data-answer-status', /^(done|failed)$/, { timeout })
      return answers(page).last()
    }
    const cited = (path: string, line: number, repository: string) => new RegExp(`/${repository}/blob/[0-9a-f]{40}/${path}#L${line}$`)

    await test.step('without the list, an English word finds nothing in German code', async () => {
      await expect(await ask(SURCHARGE, 400_000)).toContainText('Looked for the words alone. No repository has it.')
    })

    await test.step('the agent proposes the names and asks about the abbreviation that nothing explains', async () => {
      await expect(await ask(LIST_THE_NAMES)).toContainText('Proposed 2 terms: surcharge, customer number.')
      const card = chat(page).locator('[data-questions-state]').last()
      await expect(card).toHaveAttribute('data-questions-state', 'open')
      await expect(card).toContainText(SPKZ_QUESTION)
      await answerQuestions(card, {}, { q1: SPKZ_ANSWER })
      await expect(answers(page)).toHaveCount(2)
      await expect(answers(page).last()).toContainText('a customer on hold has no surcharge', { timeout: 120_000 })
    })

    await test.step('a proposed term changes no search; a Viewer reads it and cannot agree; the Editor agrees', async () => {
      await expect(await ask(SURCHARGE)).toContainText('Looked for the words alone. No repository has it.')
      const viewer = team.people[VIEWER]!.page
      await openTerms(viewer)
      await expect(termRow(viewer, 'surcharge')).toContainText('BERECHNE-ZUSCHLAG')
      await expect(viewer.locator('[data-term-agree]')).toHaveCount(0)
      await openTerms(page)
      await page.setViewportSize({ width: 320, height: 700 })
      await expect(termRow(page, 'surcharge')).toContainText('ZUSCHLAGSBERECHNUNGSPROTOKOLLDATEINAMENSERWEITERUNG')
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
      await expectNoSeriousViolations(page)
      await page.setViewportSize({ width: 1280, height: 800 })
      for (const { term } of TERMS) {
        await page.locator(`[data-term-agree="${term}"]`).click()
        await expect(page.locator(`[data-term-agree="${term}"]`)).toHaveCount(0)
      }
    })

    await test.step('with the list, the English words find the names of the code', async () => {
      const surcharge = await ask(SURCHARGE)
      await expect(surcharge).toContainText(`${TERMS[0]!.codeName} for surcharge`)
      // the column of the table, or the COBOL program that fills it: the index reads COBOL (CIX-6)
      await expect(surcharge.locator('[data-citation="code"]')).toHaveAttribute('href', new RegExp(`/${laden}/blob/[0-9a-f]{40}/(db/tabellen\\.sql#L12|batch/ZUSCHLAG\\.cbl#L\\d+)$`))
      const number = await ask(NUMBER)
      await expect(number).toContainText(`${TERMS[1]!.codeName} for customer number`)
      await expect(number.locator('[data-citation="code"]')).toHaveAttribute('href', new RegExp(`/${laden}/blob/[0-9a-f]{40}/(db/tabellen\\.sql#L2|batch/ZUSCHLAG\\.cbl#L\\d+)$`))
    })

    await test.step('a word of a Japanese comment finds its file', async () => {
      await expect((await ask(JAPANESE)).locator('[data-citation="code"]')).toHaveAttribute('href', cited('src/catalog/products\\.ts', 19, shopJa))
    })

    await test.step('with the terms turned off, the words are looked for as they are', async () => {
      await setFlag('specs.terms', '--deny-org', team.orgSlug)
      try {
        await expect(async () => expect(await (await ask(SURCHARGE)).innerText()).toContain('Looked for the words alone. No repository has it.')).toPass({ timeout: 90_000 })
      } finally {
        await setFlag('specs.terms', '--remove-deny-org', team.orgSlug)
      }
    })
  })
})
