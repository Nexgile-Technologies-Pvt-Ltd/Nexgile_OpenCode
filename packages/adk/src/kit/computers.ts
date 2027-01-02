/** An agent that works on a computer of its own, in code: a browser for named sites, a folder and small programs (docs/agents/computer.md). */
import { outputOfComputer } from '@nexgile/agent-spec/computers'
import type { AgentEntry, CalculateSpec } from './agent.ts'
import { objectOf, type AnswerClock, type Duration, type Shape } from './data.ts'
import { DescriptionError, inWords, isGroup, needs, only, said, type Role } from './entry.ts'
import { isExpr, passedOn, templateText, type ListExpr, type NamedExpr, type ObjectExpr, type TextExpr } from './expr.ts'
import { budgetOf, type StepBudgetSpec, type Written } from './scores.ts'

export interface ComputerWork {
  /** What has to be done: 'Fetch the price of every article and write them into prices.csv.' */
  goal: string
  browser: {
    /** A connection of the kind "web". */
    connection: string
    /** Nothing else is ever opened: ['portal.example.com']. "*.example.com" is everything below it. */
    sites: readonly string[]
    /** The address with which it begins. Without it, the agent opens the first page itself. */
    start?: string | TextExpr<any>
    /** "person": somebody signs in once, in this browser. "vault": the area keeps the sign-in, and the agent never sees it. */
    signIn?: 'person' | 'vault'
    /** Buttons that send something and need no question: ['Search']. One that buys, deletes or accepts terms is always asked about. */
    withoutAsking?: readonly string[]
  }
  /** It has a folder: what the browser loads and what the agent writes. At the end its files belong to the case. */
  files?: true
  /** It writes small programs in Python for the files of its folder. They have no network. */
  commands?: CalculateSpec
  /** Who sees the page and says yes before something is sent, bought, deleted or accepted. Without it, the agent only reads. */
  ask?: { to: Role; deadline: Duration; standIn?: Role; giveUp?: Duration; clock?: AnswerClock }
  budget: StepBudgetSpec
  /** The longest time of the work. The time in which it waits for people does not count. */
  timeout: Duration
}
/** What a step `computer` gives: the output of the agent, and the files of its folder. */
export type WorkedOn<Output extends Shape> = NamedExpr<{ result: ObjectExpr<Output>; files: ListExpr<'file'> }>

export const COMPUTER_FIELDS = ['goal', 'browser', 'files', 'commands', 'ask', 'budget'] as const
export const BROWSER_FIELDS = ['connection', 'sites', 'start', 'signIn', 'withoutAsking'] as const

export function computerFields(id: string, agent: AgentEntry, input: unknown, how: Record<string, unknown>): Written {
  needs(how, 'goal', 'browser', 'budget', 'timeout')
  const { goal, browser, files, commands, ask, budget } = how
  return {
    fields: said({
      agent: agent.id,
      goal,
      with: isGroup(input) && !isExpr(input) && Object.keys(input).length === 0 ? undefined : passedOn(input, `the input of the step "${id}"`),
      browser: browserOf(id, browser),
      files,
      commands: commands === undefined ? undefined : commandsOf(id, commands),
      ask: ask === undefined ? undefined : asksOf(id, ask),
      budget: budgetOf(id, budget),
    }),
    output: outputOfComputer({ output: objectOf(agent.output) }),
  }
}

function browserOf(id: string, browser: unknown): object {
  if (!isGroup(browser) || isExpr(browser)) throw new DescriptionError(`"browser" of the step "${id}" says where it may go: { connection: 'portal', sites: ['portal.example.com'] }. This is ${inWords(browser)}.`)
  only(browser, `"browser" of the step "${id}"`, BROWSER_FIELDS)
  needs(browser, 'connection', 'sites')
  const { connection, sites, start, signIn, withoutAsking } = browser
  return said({ connection, sites, start: start === undefined ? undefined : templateText(start, `"start" of the step "${id}"`), sign_in: signIn, without_asking: withoutAsking })
}

function commandsOf(id: string, commands: unknown): object {
  if (!isGroup(commands)) throw new DescriptionError(`"commands" of the step "${id}" says how long a program of the agent may take: { seconds: 60 }. This is ${inWords(commands)}.`)
  only(commands, `"commands" of the step "${id}"`, ['seconds', 'memoryMb'])
  return said({ seconds: commands.seconds, memory_mb: commands.memoryMb })
}

function asksOf(id: string, ask: unknown): object {
  if (!isGroup(ask)) throw new DescriptionError(`"ask" of the step "${id}" says who sees the page and says yes: { to: role('purchasing'), deadline: '4h' }. This is ${inWords(ask)}.`)
  only(ask, `"ask" of the step "${id}"`, ['to', 'deadline', 'standIn', 'giveUp', 'clock'])
  needs(ask, 'to', 'deadline')
  const { to, deadline, standIn, giveUp, clock } = ask
  return said({ to, deadline, stand_in: standIn, give_up: giveUp, clock })
}
