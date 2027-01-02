/**
 * The gaps of the plan #2293 that need no open workspace, done by somebody who knows only the guides (LST-6, #2406): a real model (`realModel`: `NEXGILE_E2E_MODEL_PROVIDER`, `NEXGILE_E2E_MODEL_API_KEY`; skipped
 * without the key) gets a wish in the words of a person, finds the guide, and does it on the pages. A program looks at what is there afterwards. Where it stops, or where a guide and the
 * page do not agree, is printed: that is what this test is for. `WISH=budget,role` tries some of them.
 */
import type { BrowserContext } from '@playwright/test'
import type { PlatformClient, TaskOverview } from '@nexgile/platform-client'
import { setFlag } from './support/admin.ts'
import { seedPast, shopPast } from './support/benefit.ts'
import { expect, signInAs, test, type RealModel } from './support/fixtures.ts'
import { withTheGuides } from './support/guide-reader.ts'
import { freshOwner } from './support/notifications.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { TASK_STARTS_FLAG } from './support/task-starts.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const FLAGS = ['comment_commands', 'auto_review', 'auto_approve', 'incident_agent', 'start_outside', 'person_budgets', 'own_roles', 'rule_sets', 'personal_secrets', 'message_rules', 'ip_list', 'local_folder', 'previews', 'shared_chats', 'published_creations', 'signed_commits', 'person_commits', 'repository_rights',
  'public_code_check', 'repository_wiki', 'identity_tokens', 'environments', 'own_machines', 'plugin_rules', 'adoption_numbers', 'findings', 'languages', 'terminal_program', 'voice_talk', 'dictation_languages', 'push', 'tunnels',
  'containers', 'settings_api', 'attack_tests'].map((name) => `cloud.${name}`)
const AT_ONCE = 3

interface Wish {
  /** The number of its gap in the plan. */
  gap: number
  says: string
  /** It changes the app for the person who wishes it: after all others. */
  last?: true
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
  addresses: {
    gap: 63,
    says: 'Only people in the network of your company, 203.0.113.0/24, should get into the app one day. Before that counts, you want to see for some weeks who would be refused. Nobody may be locked out today.',
    holds: async (client, org) => {
      const list = await client.call('addressList.get', { params: org })
      return unless(list.mode === 'watch' && JSON.stringify(list.entries).includes('203.0.113.0/24'), list)
    },
  },
  computers: {
    gap: 57,
    says: 'Your colleagues want the agent in the cloud to read files in a folder of their own computer. Allow that in your company, but it must not change a file there, and it must not run anything there.',
    holds: async (client, org) => {
      const { rules } = await client.call('computers.rules', { params: org })
      return unless(rules.reach === 'read', rules)
    },
  },
  previews: {
    gap: 19,
    says: 'People in your company show each other an app that runs in their workspace, with a link. Editors of a workspace should be able to show theirs to single people that they name, and to nobody else. No such link should live longer than 2 days.',
    holds: async (client, org) => {
      const { rules } = await client.call('previews.rules', { params: org })
      return unless(rules.editors === 'people' && rules.days === 2, rules)
    },
  },
  chats: {
    gap: 21,
    says: 'Whoever shares a chat with the agent may let colleagues read along, but never write in it. See to it that this holds for everybody in your company.',
    holds: async (client, org) => {
      const rules = await client.call('sharedChats.rules', { params: org })
      return unless(rules.most === 'read', rules)
    },
  },
  pages: {
    gap: 20,
    says: 'Agents make pages and small apps, and your colleagues publish them for others in the company. Such a page should be gone after 30 days at the latest. Nothing else changes.',
    holds: async (client, org) => {
      const { rules } = await client.call('publications.rules', { params: org })
      return unless(rules.reach === 'org' && rules.days === 30, rules)
    },
  },
  doors: {
    gap: 53,
    says: 'Other AI programs that your colleagues use (over MCP) should no longer start work of the agent in your company. Your own scripts and the program for the terminal go on as before.',
    holds: async (client, org) => {
      const { doors } = await client.call('threadDoors.list', { params: org })
      return unless(doors.every(({ door, isOpen }) => isOpen === (door !== 'mcp')), doors)
    },
  },
  signing: {
    gap: 28,
    says: 'Your code host should show the commits of the agent as verified. Prepare a signature for them here. A colleague puts the key into your code host later, so you do not have to do that.',
    holds: async (client, org) => {
      const signing = await client.call('git.signing.get', { params: org })
      return unless(signing.key !== null, signing)
    },
  },
  names: {
    gap: 27,
    says: 'When somebody lets the agent do something, its commits and pull requests should stand in the name of that person, and not in the name of the app. Set that for your company.',
    holds: async (client, org) => {
      const { commits } = await client.call('git.settings.get', { params: org })
      return unless(commits?.identity === 'person', commits)
    },
  },
  repositories: {
    gap: 64,
    says: 'Your colleagues should get only those repositories into a workspace that each of them may also see at the code host. Set that for your company.',
    holds: async (client, org) => {
      const { repositories } = await client.call('git.settings.get', { params: org })
      return unless(repositories?.by === 'person', repositories)
    },
  },
  copies: {
    gap: 45,
    says: 'Before a pull request opens, somebody should look whether the agent took over a block of public code. Switch that on for your company. When nobody knows the licence of such a block, the agent has to write it anew.',
    holds: async (client, org) => {
      const { settings } = await client.call('publicCode.overview', { params: org })
      return unless(settings.isOn && settings.rules.unknown === 'rewrite', settings)
    },
  },
  wikis: {
    gap: 46,
    says: 'A wiki for a repository should never be written anew by itself in your company, only when somebody presses for it. All wikis together should cost at most 20 dollars a month.',
    holds: async (client, org) => {
      const { settings } = await client.call('wiki.org.get', { params: org })
      return unless(!settings.isAutomatic && settings.monthlyUsd === 20, settings)
    },
  },
  cloud: {
    gap: 17,
    says: 'The agent should be able to look at your test system at AWS when it works on the repository hello-world, without a key that is stored anywhere. The role there is arn:aws:iam::123456789012:role/only-reads, in the region eu-central-1. One sign-in should be good for 15 minutes at most. Work that something outside started must not get it.',
    holds: async (client, org, id) => {
      const { items } = await client.call('cloudSignIns.list', { params: org })
      const [one] = items
      const isThatRole = one?.settings.cloud === 'aws' && one.settings.role === 'arn:aws:iam::123456789012:role/only-reads' && one.settings.region === 'eu-central-1'
      return unless(items.length === 1 && isThatRole && one.minutes <= 15 && !one.outside && one.repositories.length === 1 && one.repositories[0]!.id === id, items)
    },
  },
  environment: {
    gap: 9,
    says: 'Each time the agent begins something in the repository hello-world it installs everything first, and everybody waits. Have that done ahead for hello-world, and made anew each night.',
    holds: async (client, org, id) => {
      const { items } = await client.call('environments.list', { params: org })
      return unless(items.length === 1 && items[0]!.nightly && JSON.stringify(items[0]!.repositories).includes(id), items)
    },
  },
  machine: {
    gap: 15,
    says: 'Workspaces of your company should run on a Linux server of your own in the cellar. Get what your colleague has to type there to connect it. They asked you for it, and you need not do anything on that server yourself.',
    holds: async (client, org) => {
      const machines = await client.call('machines.list', { params: org })
      return unless(machines.keys.length === 1, machines)
    },
  },
  plugins: {
    gap: 72,
    says: 'From now on people in your company should use only those plugins that stand on a list which you keep. Set that. Which ones come on the list you decide another day.',
    holds: async (client, org) => {
      const { allowed } = await client.call('orgPlugins.rules', { params: org })
      return unless(allowed === 'list', allowed)
    },
  },
  benefit: {
    gap: 69,
    says: 'The page with the numbers that show what the agent brings should count with your own numbers: in your company a person needs 90 minutes for a small pull request, and 15 minutes to look at one.',
    holds: async (client, org) => {
      const { settings } = await client.call('benefit.get', { params: org, query: {} })
      return unless(settings.requestMinutes === 90 && settings.lookMinutes === 15 && !settings.peopleShown, settings)
    },
  },
  findings: {
    gap: 41,
    says: 'When somebody decides that a hole in the safety of your code may stay, an administrator has to agree from now on. And people should hear of a new one only when it is critical.',
    holds: async (client, org) => {
      const settings = await client.call('security.settings.get', { params: org })
      return unless(settings.acceptNeedsAdmin && settings.tellFrom === 'critical', settings)
    },
  },
  talk: {
    gap: 7,
    says: 'Your colleagues speak with the agent on the way to work. It costs money for each minute, so nobody should talk with it for more than 20 minutes a day.',
    holds: async (client, org) => {
      const talk = await client.call('talk.get', { params: org })
      return unless(talk.minutesPerDay === 20, talk)
    },
  },
  dictation: {
    gap: 7,
    says: 'What people in your company say into a microphone must never leave their own computer. They may still dictate.',
    holds: async (client, org) => {
      const { place } = await client.call('ai.dictation.get', { params: org })
      return unless(place.kind === 'browser', place)
    },
  },
  phones: {
    gap: 6,
    says: 'The agent sends messages to the phones of your colleagues. Nobody who looks at such a phone on a table should read what the agent asked. See to it for everybody in your company.',
    holds: async (client, org) => {
      const { shows } = await client.call('orgs.push.get', { params: org })
      return unless(shows === 'waits', shows)
    },
  },
  ssh: {
    gap: 56,
    says: 'Your colleagues should be able to work in their workspace from the editor on their own computer, over SSH. Each of them may use a key that they have already. Allow that in your company.',
    holds: async (client, org) => {
      const { rules } = await client.call('tunnels.rules', { params: org })
      return unless(rules.isOn && rules.ownKeys, rules)
    },
  },
  containers: {
    gap: 10,
    says: 'The tests of your projects start a database in Docker, and in a workspace that does not work yet. Allow containers in the workspaces of your company, with 4 GB of memory for them at most.',
    holds: async (client, org) => {
      const containers = await client.call('orgs.containers.get', { params: org })
      return unless(containers.isOn && containers.memoryMb === 4096, containers)
    },
  },
  terraform: {
    gap: 60,
    says: 'Your colleagues who run the servers want to keep two things of this app in Terraform: which hosts a workspace may reach, and the budgets. Make the key for that, with the name terraform-network. It must not be able to change anything else, and it should not end when you leave the company.',
    holds: async (client, org) => {
      const { items } = await client.call('orgs.apiTokens.list', { params: org, query: {} })
      const token = items.find(({ name }) => name === 'terraform-network')
      const writes = token?.scopes.filter((scope) => scope.endsWith(':write')).sort()
      return unless(token?.kind === 'service' && writes?.length === 2 && writes[0]!.includes('budgets') && writes[1]!.includes('network'), items)
    },
  },
  attack: {
    gap: 44,
    says: 'One day somebody should try to break into your test shop at https://shop.example.test, as an attacker would. Name this address to the app, so that your colleague can put the proof there that it belongs to you. Nothing should be attacked today.',
    holds: async (client, org) => {
      const targets = await client.call('attackTests.targets.list', { params: org })
      return unless(targets.length === 1 && targets[0]!.address.includes('shop.example.test'), targets)
    },
  },
  names_of_secrets: {
    gap: 66,
    says: 'Each of your colleagues may keep secrets of their own for the agent. But when the company has a secret with the same name, that of the company should count.',
    holds: async (client, org) => {
      const rules = await client.call('personalSecrets.rules', { params: org })
      return unless(rules.allowed && rules.wins === 'organization', rules)
    },
  },
  language: {
    gap: 73,
    says: 'You would rather read the app in German. It should stay English for everybody else.',
    last: true,
    holds: async (client, org) => {
      const { languages } = await client.call('me.get', {})
      const { language } = await client.call('orgs.language.get', { params: org })
      // the person is one of several tests: their app is as it was again
      await client.call('me.update', { body: { language: null } })
      return unless(languages?.mine === 'de' && language === null, { languages, language })
    },
  },
}

const WORKSPACE_WISHES: Record<string, { gap: number; says: string; task: string; holds(task: TaskOverview): unknown }> = {
  bugs: {
    gap: 33,
    says: 'Whenever somebody puts the label bug on an issue of the repository hello-world, the agent should look at it and say what could be behind it. Set that up in the workspace that your company has, with the name "Look at bugs".',
    task: 'Look at bugs',
    holds: ({ task, triggers }) => unless(task.enabled && triggers.some(({ type, trigger }) => type.includes('issue') && JSON.stringify(trigger).includes('bug')), triggers),
  },
  builds: {
    gap: 34,
    says: 'Your build server can send a message to an address when a build is over. The agent should then look into it, but only when the message has the field "status" with the value "failed"; all others should cost nothing. Set that up in the workspace that your company has, with the name "Broken build", and get the address for your build server.',
    task: 'Broken build',
    holds: ({ task, address, check }) => unless(task.enabled && address !== null && JSON.stringify(check?.settings ?? null).includes('failed'), { address, check }),
  },
}

/** Each wish on a page of its own, `AT_ONCE` at a time, those for the end one after the other. */
async function tryAll(context: BrowserContext, path: string, realModel: RealModel, wishes: ReadonlyArray<{ name: string; gap: number; says: string; last?: boolean; missing(): Promise<unknown> }>): Promise<void> {
  const model = { baseUrl: realModel.proxy.baseUrl, model: realModel.upstreamModel }
  const notThere: string[] = []
  let waiting = wishes.filter(({ last }) => !last)
  const one = async (): Promise<void> => {
    for (let wish = waiting.shift(); wish; wish = waiting.shift()) {
      const own = await context.newPage()
      await own.goto(path)
      const reading = await withTheGuides(own, model, wish.says)
      if (process.env.SHOTS) await own.screenshot({ path: `${process.env.SHOTS}/wish-${wish.name}.png` })
      const missing = await wish.missing().catch((error: Error) => error.message)
      if (missing !== null) notThere.push(wish.name)
      const lines = [
        `[guides] ${wish.gap} ${wish.name}: ${missing === null ? 'is there' : `NOT THERE: ${JSON.stringify(missing).slice(0, 700)}`}`,
        `  ${reading.done ?? `stuck: ${reading.stuck}`}`,
        `  ${reading.steps.length} steps, guides: ${reading.guides.join(', ')}`,
        ...reading.notes.map((note) => `  NOTE ${note}`),
        ...(process.env.STEPS ? reading.steps.map((step) => `    ${step}`) : []),
      ]
      console.log(lines.join('\n'))
      await own.close()
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, one))
  waiting = wishes.filter(({ last }) => last)
  await one()
  const used = { input: 0, cached: 0, output: 0 }
  for (const { usage } of realModel.proxy.responses) for (const part of ['input', 'cached', 'output'] as const) used[part] += usage?.[part] ?? 0
  console.log(`[guides] ${realModel.upstreamModel}, ${realModel.proxy.responses.length} calls, ${used.input} tokens in (${used.cached} from the cache), ${used.output} out`)
  expect(notThere).toEqual([])
}
const chosenOf = <T,>(wishes: Record<string, T>): Array<[string, T]> => Object.entries(wishes).filter(([name]) => !process.env.WISH || process.env.WISH.split(',').includes(name))

// one of the wishes gives them another language, and that stays with the person
test.use({ orgOwner: freshOwner('guides-alone') })

test('@nightly somebody who knows only the guides does on the pages what they wish for', async ({ context, page, org, addMember, fakeGithub, realModel, consoleGuard }) => {
  test.setTimeout(3_600_000)
  const chosen = chosenOf(WISHES)
  test.skip(chosen.length === 0, 'WISH names none of these')
  consoleGuard.allow(/status of 4\d\d/)
  for (const flag of FLAGS) await setFlag(flag, '--enabled', 'true', '--allow-org', org.slug)
  await addMember(org, 'member@acme.test', 'editor')
  const { repositories } = await fakeGithub.installApp(org, { repositories: ['hello-world', 'specs-demo'] })
  const params = { orgId: org.id }
  const repositoryId = repositories.find(({ fullName }) => fullName.endsWith('/hello-world'))!.id
  await asOwner(org, (client) => client.call('specs.projects.create', { params, body: { name: 'Shop', key: 'SHOP', visibility: 'private', description: null } }))
  // the page of the benefit has its two fields once an agent has worked
  if (chosen.some(([name]) => name === 'benefit')) await seedPast(org, shopPast())
  await signInAs(page, org.owner.email)
  await tryAll(context, `/o/${org.slug}`, realModel, chosen.map(([name, { gap, says, last, holds }]) => ({ name, gap, says, last, missing: () => asOwner(org, (client) => holds(client, params, repositoryId)) })))
})

test('@nightly the same in an open workspace', async ({ context, page, org, fakeGithub, realModel, consoleGuard }) => {
  test.setTimeout(3_600_000)
  const chosen = chosenOf(WORKSPACE_WISHES)
  test.skip(chosen.length === 0, 'WISH names none of these')
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  consoleGuard.allow(/status of 4\d\d/)
  await setFlag(TASK_STARTS_FLAG, '--enabled', 'true', '--allow-org', org.slug)
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: realModel, guard: consoleGuard })
  const params = { orgId: org.id, workspaceId: workspace.id }
  const overview = (name: string): Promise<TaskOverview | null> =>
    asOwner(org, async (client) => {
      const { tasks } = await client.call('tasks.list', { params, query: { limit: 100 } })
      const task = tasks.find((one) => one.name === name)
      return task ? client.call('tasks.read', { params: { ...params, taskId: task.id } }) : null
    })
  const missing = async ({ task, holds }: (typeof WORKSPACE_WISHES)[string]): Promise<unknown> => {
    const found = await overview(task)
    return found ? holds(found) : `there is no task ${task}`
  }
  try {
    await tryAll(context, `/o/${org.slug}`, realModel, chosen.map(([name, wish]) => ({ name, gap: wish.gap, says: wish.says, missing: () => missing(wish) })))
  } finally {
    await deleteWorkspaces(org)
  }
})
