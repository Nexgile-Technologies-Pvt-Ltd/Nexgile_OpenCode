/**
 * PRQ-6: whose name counts for a session at a Git server. It is decided again at each use, so a switch, an account that was unlinked
 * or a second person who writes into the turn holds at once.
 *
 * Our bot does something only where the organisation did not ask for the person, where nobody known asked (a schedule, an event, a
 * service's token), or where the person has no account there and the organisation does not require one. An account that stopped
 * working is no reason for the bot: then nothing is done until the person linked it again.
 */
import type { RunnerPersonGit, RunnerPersonGitServer } from '@nexgile/platform-client/internal'
import { GIT_SERVER_NAMES, type ActingAt, type GitTurnPerson, type NobodyReason } from '@nexgile/shared/git/person-git'
import { nameOf } from './addresses.ts'

export interface Named {
  login: string
  name: string
  email: string
}

export type Acting =
  /** `beside`: the person whom its commits name as well. */
  | { as: 'bot'; why: Extract<ActingAt, { as: 'bot' }>['why']; beside: Named | null }
  | { as: 'person'; personId: string; person: Named }
  /** `person`: whose name a commit gets all the same, when only what goes out waits. */
  | { as: 'nobody'; why: NobodyReason; person: Named | null }

/** `idle`: the session does not work now, so nothing is done in anybody's name. */
export function decide(choice: Pick<RunnerPersonGit, 'identity' | 'required' | 'isHere'>, server: Pick<RunnerPersonGitServer, 'person' | 'needs'>, who: GitTurnPerson | 'idle'): Acting {
  const bot = (why: Extract<ActingAt, { as: 'bot' }>['why'], beside: Named | null = null): Acting => ({ as: 'bot', why, beside })
  if (choice.identity === 'bot') return bot(null)
  if (choice.identity === 'bot_with_person') {
    const beside = who !== 'idle' && who.kind === 'person' && choice.isHere ? server.person : null
    return bot(!beside && who !== 'idle' && who.kind === 'nobody' ? who.start ?? 'no_person' : null, beside)
  }
  if (who === 'idle') return { as: 'nobody', why: 'idle', person: null }
  if (who.kind === 'nobody') return bot(who.start ?? 'no_person')
  const orNobody = (why: Exclude<NobodyReason, 'ended' | 'sso' | 'idle'>): Acting => (choice.required ? { as: 'nobody', why, person: null } : bot(why))
  if (who.kind === 'several') return orNobody('several')
  if (!choice.isHere) return orNobody('away')
  if (server.needs === 'ended' || server.needs === 'sso') return { as: 'nobody', why: server.needs, person: server.person }
  if (server.needs) return orNobody(server.needs)
  return server.person ? { as: 'person', personId: who.id, person: server.person } : orNobody('not_linked')
}

/** Without what only the runner uses. */
export function shown(acting: Acting, server: Pick<RunnerPersonGitServer, 'provider' | 'host' | 'baseUrl'>): ActingAt {
  const { provider } = server
  const host = nameOf(server)
  if (acting.as === 'person') return { as: 'person', provider, host, login: acting.person.login, name: acting.person.name }
  if (acting.as === 'bot') return { as: 'bot', why: acting.why, ...(acting.beside && { beside: acting.beside.name }), provider, host }
  return { as: 'nobody', why: acting.why, provider, host }
}

const NO_PERSON = 'Nobody known asked for this, and this organisation wants commits and pull requests in the name of a person.'

/** Why nothing is done, for whoever reads the output of the command. The page's name is the one that the web app shows. */
export function refusalWords(why: NobodyReason, provider: ActingAt['provider']): string {
  const server = GIT_SERVER_NAMES[provider]
  const words: Record<NobodyReason, string> = {
    not_linked: `Link your ${server} account (Account, Git accounts): this organisation puts commits and pull requests in the name of the person who works.`,
    ended: `Link your ${server} account again (Account, Git accounts): ${server} does not take the access that you allowed any more.`,
    sso: `Link your ${server} account again (Account, Git accounts): your organisation at ${server} wants you to sign in through its own provider first.`,
    several: 'More than one person wrote what is worked on now, and this organisation wants commits and pull requests in the name of one. A message from one of them alone lets it go on.',
    away: 'The person who asked for this is not in the workspace now, and this organisation wants commits and pull requests in their name.',
    no_sign_in: `This organisation wants commits and pull requests in the name of the person who works, and nobody can link an account at this ${server} yet.`,
    no_person: NO_PERSON,
    schedule: NO_PERSON,
    event: NO_PERSON,
    service: NO_PERSON,
    idle: 'Nobody works in this session now, so nothing is done in the name of a person. Write a message in it to go on.',
  }
  return `${words[why]} Nothing was done, in nobody's name.`
}
