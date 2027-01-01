/**
 * Ten of the gaps of the plan #2293, done by somebody who knows only the guides (LST-6, #2406): a real model (`realModel`: `NEXGILE_E2E_MODEL_PROVIDER`, `NEXGILE_E2E_MODEL_API_KEY`; skipped
 * without the key) gets a wish in the words of a person, finds the guide, and does it on the pages. A program looks at what is there afterwards. Where it stops, or where a guide and the
 * page do not agree, is printed: that is what this test is for. `WISH=budget,role` tries some of them.
 */
import type { PlatformClient } from '@nexgile/platform-client'
import { setFlag } from './support/admin.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { withTheGuides, type Reading } from './support/guide-reader.ts'
import { asOwner } from './support/workspace.ts'

const FLAGS = ['comment_commands', 'auto_review', 'auto_approve', 'incident_agent', 'start_outside', 'person_budgets', 'own_roles', 'rule_sets', 'personal_secrets', 'message_rules'].map((name) => `cloud.${name}`)
const AT_ONCE = 3

interface Wish {
  /** The number of its gap in the plan. */
  gap: number
  says: string
  /** What has to be there afterwards: null when it is, else what was found. */
  holds(client: PlatformClient, org: { orgId: string }, repositoryId: string): Promise<unknown>
}
const unless = (is: boolean, found: unknown): unknown => (is ? null : found)

const WISHES: Record<string, Wish> = {
  comments: {
    gap: 5,
    says: 'Your colleagues want to write a command into a comment of a pull request of the repository hello-world, so that the agent does something there. Allow that for hello-world only, and see to it that one such command never costs more than 2 dollars.',
    holds: async (client, org, id) => {
      const { repositories } = await client.call('commentCommands.repositories.list', { params: org })
      const on = repositories.filter((one) => one.isOn)
      return unless(on.length === 1 && on[0]!.repositoryId === id && on[0]!.budgetUsd === 2, repositories)
    },
  },
  review: {
    gap: 25,
    says: 'The agent should read every new pull request of the repository hello-world before a person does, and say what it thinks of it. Turn that on for hello-world.',
    holds: async (client, org, id) => {
      const { repositories } = await client.call('reviews.repositories.list', { params: org })
      const on = repositories.filter((one) => one.isOn)
      return unless(on.length === 1 && on[0]!.repositoryId === id, repositories)
    },
  },
  approve: {
    gap: 30,
    says: 'Pull requests of the repository hello-world that change nothing but files below docs/, and at most 20 lines, should not have to wait for a person one day. Prepare that for hello-world. It is fine when it only watches at first.',
    holds: async (client, org, id) => {
      const { rules } = await client.call('reviews.approvals.overview', { params: org })
      const [rule] = rules
      return unless(rules.length === 1 && rule!.repository.id === id && rule!.paths.every((one) => one.startsWith('docs/')) && rule!.maxLines === 20, rules)
    },
  },
  alarms: {
    gap: 38,
    says: 'When an alarm comes in for the project Shop, an agent should look at what broke in the repository hello-world and tell your team in Slack, through the address https://hooks.slack.com/services/T0/B0/made-up-by-a-test. It must not prepare any repair. Set that up.',
    holds: async (client, org, id) => {
      const { items } = await client.call('incidents.agents.list', { params: org })
      const [agent] = items
      return unless(items.length === 1 && agent!.tells === 'hooks.slack.com' && !agent!.mayRepair && agent!.repositories.some((one) => one.id === id), items)
    },
  },
  key: {
    gap: 52,
    says: 'A script of yours shall start threads of the agent each night and read what came out. Make a key for it, with the name night-script, that can do no more than that and is good for 30 days at most.',
    holds: async (client, org) => {
      const { items } = await client.call('orgs.apiTokens.list', { params: org, query: {} })
      const [token] = items
      const isOfThreads = token?.scopes.length === 2 && ['threads:read', 'threads:write'].every((scope) => token.scopes.includes(scope))
      return unless(items.length === 1 && token!.name === 'night-script' && isOfThreads && Date.parse(token!.expiresAt) < Date.now() + 30.5 * 86_400_000, items)
    },
  },
  budget: {
    gap: 61,
    says: 'Nobody in your company should use more than 40 dollars of AI in a month. Whoever gets there has to wait for the next month.',
    holds: async (client, org) => {
      const { budgets } = await client.call('budgets.list', { params: org })
      return unless(budgets.some((one) => one.scope === 'each_person' && one.period === 'month' && one.amountUsd === 40), budgets)
    },
  },
  role: {
    gap: 62,
    says: 'Your colleague Mia Member should be able to read the audit log of the company, without running anything else there. Make a role of your own for that, call it Log reader, and give it to Mia.',
    holds: async (client, org) => {
      const { own } = await client.call('roles.list', { params: org })
      const role = own.find(({ name }) => name === 'Log reader')
      const holders = role && (await client.call('roles.holders', { params: { ...org, roleId: role.id }, query: {} })).items
      return unless(role?.rights.length === 1 && role.rights[0]!.includes('audit') && holders?.length === 1 && holders[0]!.name === 'Mia Member', { own, holders })
    },
  },
  rules: {
    gap: 65,
    says: 'In the repository hello-world the agent should ask a person before each command that changes something, whoever works there. In all other repositories everything stays as it is.',
    holds: async (client, org, id) => {
      const { items } = await client.call('ruleSets.list', { params: org })
      const asks = items.filter(({ rules }) => rules.approvals?.includes('commands'))
      const places = (await Promise.all(asks.map(async (set) => (await client.call('ruleSets.places', { params: { ...org, setId: set.id }, query: {} })).items))).flat()
      return unless(places.length === 1 && places[0]!.kind === 'repository' && places[0]!.id === id, { items, places })
    },
  },
  secret: {
    gap: 66,
    says: 'You have a token of your own for the ticket system of your company: made-up-by-a-test-4711. The agents that work for you may use it, under the name TICKET_TOKEN. Nobody else in the company may get at it.',
    holds: async (client, org) => {
      const { items } = await client.call('me.secrets.list', { params: org })
      return unless(items.length === 1 && items[0]!.name === 'TICKET_TOKEN' && items[0]!.everywhere, items)
    },
  },
  messages: {
    gap: 71,
    says: 'The numbers of your customers look like KD-123456. None of them may go to an AI model when somebody writes one into a message by mistake. The message itself should still go on, without the number.',
    holds: async (client, org) => {
      const { items } = await client.call('messageRules.get', { params: org })
      return unless(items.some(({ on, then, what, set }) => on && !set && then === 'hide' && what.kind === 'pattern' && new RegExp(what.pattern).test('KD-123456')), items)
    },
  },
}

test('@nightly somebody who knows only the guides does ten things on the pages', async ({ context, page, org, addMember, fakeGithub, realModel, consoleGuard }) => {
  test.setTimeout(3_600_000)
  consoleGuard.allow(/status of 4\d\d/)
  const chosen = Object.entries(WISHES).filter(([name]) => !process.env.WISH || process.env.WISH.split(',').includes(name))
  for (const flag of FLAGS) await setFlag(flag, '--enabled', 'true', '--allow-org', org.slug)
  await addMember(org, 'member@acme.test', 'editor')
  const { repositories } = await fakeGithub.installApp(org, { repositories: ['hello-world', 'specs-demo'] })
  const params = { orgId: org.id }
  const repositoryId = repositories.find(({ fullName }) => fullName.endsWith('/hello-world'))!.id
  await asOwner(org, (client) => client.call('specs.projects.create', { params, body: { name: 'Shop', key: 'SHOP', visibility: 'private', description: null } }))
  await signInAs(page, org.owner.email)

  const readings = new Map<string, Reading & { missing: unknown; minutes: number }>()
  const waiting = [...chosen]
  const one = async (): Promise<void> => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const [name, wish] = next
      const own = await context.newPage()
      const began = Date.now()
      await own.goto(`/o/${org.slug}`)
      const reading = await withTheGuides(own, { baseUrl: realModel.proxy.baseUrl, model: realModel.upstreamModel }, wish.says)
      if (process.env.SHOTS) await own.screenshot({ path: `${process.env.SHOTS}/wish-${name}.png` })
      const missing = await asOwner(org, (client) => wish.holds(client, params, repositoryId)).catch((error: Error) => error.message)
      readings.set(name, { ...reading, missing, minutes: (Date.now() - began) / 60_000 })
      console.log(`[guides] ${wish.gap} ${name}: ${missing === null ? 'is there' : `NOT THERE: ${JSON.stringify(missing).slice(0, 700)}`}\n  ${reading.done ?? `stuck: ${reading.stuck}`}\n  ${reading.steps.length} steps, guides: ${reading.guides.join(', ')}\n${reading.notes.map((note) => `  NOTE ${note}\n`).join('')}${process.env.STEPS ? reading.steps.map((step) => `    ${step}\n`).join('') : ''}`)
      await own.close()
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, one))

  const used = { input: 0, cached: 0, output: 0 }
  for (const { usage } of realModel.proxy.responses) for (const part of ['input', 'cached', 'output'] as const) used[part] += usage?.[part] ?? 0
  console.log(`[guides] ${realModel.upstreamModel}, ${realModel.proxy.responses.length} calls, ${used.input} tokens in (${used.cached} from the cache), ${used.output} out`)
  expect([...readings].filter(([, { missing }]) => missing !== null).map(([name]) => name)).toEqual([])
})
