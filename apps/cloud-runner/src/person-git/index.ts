/**
 * PRQ-6: commits, pushes and pull requests of a workspace in the name of the person who works, where the organisation chose it
 * (docs/security/person-git-tokens.md; what follows for a session's commands is in config.ts, github-api.ts and decide.ts).
 *
 * While the switch is off, or the organisation has our bot, nothing of this is made: every command has the runner's credential
 * socket, as before (a folder that was made before that says so, for the commands that have it). Otherwise each session gets a folder of its own (`@nexgile/shared/sandbox/session-git`), made before its turn:
 *
 * - `credentials.sock`, the credential socket (`github/credential-socket.ts`) with this session's rights: an access for a push
 *   through the platform in the person's name, and for fetching one that only reads: at GitHub our bot's, and elsewhere, where a
 *   server makes none that is limited so, one for fetching through the platform. Where the bot does it (nobody known asked, or the
 *   person has no account and need not have one) it is as before.
 * - `github.sock`, the API of GitHub for `gh`.
 * - `signing.sock`, which gets the signature of a commit (PRQ-7).
 * - `gitconfig`, `command` and `names`, the settings of Git.
 *
 * A session acts for the person of its turn while the turn runs, and `GRACE_MS` longer for what the turn started. The shell of a
 * session is of the person who opened it, until somebody else types into it. Commands of no session do nothing in a person's name.
 *
 * PRQ-7: where the organisation signs commits, there are these folders too, whoever's name stands on a commit, with what signs it in the
 * settings (docs/cloud/signed-commits.md). What the runner commits by itself gets the settings of a folder of its own, `ownEnv`.
 *
 * CTL-5: where the organisation lets people do only what they may at the Git host (`checksPushes`), our bot pushes only what everybody whose work it is may push
 * themselves. Then there are these folders too, whoever's name stands on a commit, a session has no access that could push, and its pushes go through the platform.
 *
 * `turnBegins` tells the session manager what holds, `onAsk` that something waits for an account. It then asks the platform again
 * every `LOOK_MS`, for as long as somebody may be about to link it, and says so once it is there.
 */
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { BOT_PUSH_PEOPLE_MAX, type RunnerCommitSigning, type RunnerPersonGit, type RunnerPersonGitServer, type RunnerPersonPull } from '@nexgile/platform-client/internal'
import type { PullRequestBy } from '@nexgile/server-core/github-host-hooks'
import { verifySshSignature } from '@nexgile/shared/git/ssh-signature'
import { isAccountNeed, type AccountAsk, type AccountNeed, type ActingAt, type GitTurnPerson, type NobodyReason, type PersonGitHost, type PersonGitSession, type PullRequestName } from '@nexgile/shared/git/person-git'
import { gitSettingsEnv, OTHER_COMMANDS, SESSION_GIT_FILES, sessionGitEnv, sessionGitName, shellOf } from '@nexgile/shared/sandbox'
import { emptyFolder } from '../empty-folder.ts'
import type { GitHubHost } from '../github/host.ts'
import type { LineSocket } from '../github/line-socket.ts'
import { startCredentialSocket, type CredentialAnswer, type CredentialSocket, type CredentialSocketOptions } from '../github/credential-socket.ts'
import { tokenForRepository, type GitHubTokenBroker } from '../github/token-broker.ts'
import type { RunnerEventEntry } from '../events-outbox.ts'
import { logEvent } from '../log.ts'
import { addressAsked, addressesOf, nameOf, remotesOf, repositoryAt, repositoryOfOurs, serverAt, webOf } from './addresses.ts'
import { commandFile, globalFile, namesFiles, signingFiles, type ServerNames, type SignedNames } from './config.ts'
import { PersonGitRefusal, PLATFORM_AWAY, type PersonGitConnection } from './connection.ts'
import { decide, refusalWords, shown, type Acting } from './decide.ts'
import { createCommitBook, type HeldName } from './commits.ts'
import { branchOf, startGitHubApiSocket, type GitHubApiSocket, type PullToOpen } from './github-api.ts'
import { NO_SIGNING, SigningRefusal, type SigningConnection } from './signing.ts'
import { startSigningSocket } from './signing-socket.ts'

/** What a turn started may still push this long after it. */
export const GRACE_MS = 2 * 60_000
export const LOOK_MS = 15_000
/** So long the answer "the organisation has no key" holds; what begins at one time asks once. */
export const NO_KEY_MS = 2_000
/** A turn, a shell and a button begin with what the organisation chose by then, not with what it said half a minute ago: what somebody has just saved holds for the next message. */
export const BEGINS_MS = 2_000
/** Git asks the platform for the branches first: by then a server that took the access back has said so. */
export const PUSH_LOOK_MS = 3_000
/** Nobody links an account hours later without writing again, which asks anew. */
export const LOOK_FOR_MS = 60 * 60_000
/** The folders that were used longest ago go first; the next turn, shell or button makes them again. */
export const KEPT_FOLDERS = 200

/** `gh` runs only with one; the runner puts the real one in its place. */
const NO_TOKEN = 'nexgile'

const NOT_CONNECTED = 'This repository is not connected to this cloud workspace.'
/** Git was asked for a repository in a spelling that the session's settings do not know. */
const otherAddress = (cloneUrl: string | undefined): string => (cloneUrl ? `In this session the repository is at ${cloneUrl}. Use this address as it is written here.` : NOT_CONNECTED)

export interface PersonGitOptions {
  connection: PersonGitConnection
  /** Whether the platform has it on for this workspace, or has not said yet. */
  isOn: () => boolean
  /** PRQ-7: whose key signs, and `git-sign-nexgile` as Git's settings name it. */
  signing: { connection: SigningConnection; isOn: () => boolean; program: string }
  /** Something is done in the name of people: from now on no command may have the socket that all shared, also one that runs already. */
  onFirst: () => Promise<void>
  /** Where the sessions' folders go (`sessionGitDirOf`): every sandbox hides it. */
  root: string
  homeDir: string
  /** The credential helper, as Git's settings name it. */
  helper: string
  host: GitHubHost
  allowHttp: boolean
  hostTokens: CredentialSocketOptions['hostTokens']
  /** The bot's tokens: all that it may, for `gh` without writing to a repository, and for reading only. */
  brokers: Record<'full' | 'talk' | 'read', GitHubTokenBroker>
  /** CTL-3: why whoever works in this session does not merge, or undefined. */
  mergeRefusal?: (sessionId: string, who: GitTurnPerson | 'idle') => Promise<string | undefined>
  /** CTL-5: whose right to push counts for what our bot pushes there; none: nobody known asked. Null: nobody can say whose work it is. */
  writersFor: (sessionId: string, who: GitTurnPerson | 'idle') => readonly string[] | null
  /** PRQ-9: why no session approves a pull request, or undefined. */
  neverApproves?: () => string | undefined
  /** The hooks that read `nexgile.coAuthor` and `nexgile.noCommit`, for sessions without hooks of their own. */
  hooksDir: () => string
  /** Where it keeps which commits are not told yet, and where they are told (commits.ts). */
  configDir: string
  emit: (events: RunnerEventEntry[]) => void
  now?: () => number
  lookMs?: number
  pushLookMs?: number
}

export interface PersonGitSessions extends PersonGitHost {
  /** Asks what the organisation chose: before the first session, and when the switch changed. */
  follow(): Promise<void>
  /** The shell of a session was opened by this person (null: nobody known), and somebody typed into it. */
  shellOpened(sessionId: string, personId: string | null): Promise<void>
  shellTyped(sessionId: string, personId: string | null): void
  /**
   * Opens a pull request in the name of who works in the session, or pressed the button. `remote`: the address that the checkout has.
   * Null: the bot opens it, as before.
   */
  openPull(by: PullRequestBy, remote: string, pull: Omit<PullToOpen, 'repository'>): Promise<RunnerPersonPull | null>
  /** CTL-5: before the app itself writes to a repository for these people, as it does when it merges. It throws in words when one of them may not. */
  mayWrite(people: readonly string[], remote: string): Promise<void>
  stop(): void
}

type Who = GitTurnPerson | 'idle'

/** For Git that the runner runs by itself (`ownEnv`). */
const OWN = 'the runner itself'
/** For Git that the app runs because a person pressed a button. */
const handsOf = (personId: string): string => `hands of ${personId}`

interface Place {
  /** What its folder is named for. */
  id: string
  folder: string
  who: () => Who
  hasHooks: boolean
  sockets: Array<Pick<CredentialSocket | GitHubApiSocket | LineSocket, 'close'>>
  /** What its files have now. */
  written: Map<string, string>
  usedAt: number
}

interface Turn extends Pick<PersonGitSession, 'person' | 'place'> {
  /** When the turn ended; null while it runs. */
  endedAt: number | null
  /** What held at each Git server, as its commands had it last. */
  at: ActingAt[]
}

/** How many pull requests it remembers whose name they have. */
const OPENED_KEPT = 500

/** Null: there is nothing to say, since the organisation did not ask for a person's name or our bot simply does it. */
const nameOfPull = (at: Extract<ActingAt, { as: 'bot' }>): PullRequestName | null => (at.why || at.beside ? { as: 'bot', ...(at.why && { why: at.why }), ...(at.beside && { beside: at.beside }) } : null)

export function createPersonGit(options: PersonGitOptions): PersonGitSessions {
  const { connection, brokers, host, signing } = options
  const now = options.now ?? Date.now
  const places = new Map<string, Promise<Place>>()
  const turns = new Map<string, Turn>()
  const shells = new Map<string, GitTurnPerson>()
  const listeners = new Set<(ask: AccountAsk, state: 'needed' | 'there') => void>()
  const waiting = new Map<string, { ask: AccountAsk; until: number }>()
  /** Whose name a pull request got: by its address, or by who opened it (`openedBy`) while our bot does that itself. */
  const opened = new Map<string, PullRequestName>()
  const openedBy = (id: string, head: string, web: string): string => `${id}\n${head}\n${web}`
  /** The local stack's GitHub has one port for `gh` and another one for everything else. */
  const pageOf = (url: string): string => {
    const at = URL.canParse(url) ? new URL(url) : null
    return at ? `${at.hostname}${at.pathname.replace(/\/+$/, '')}`.toLowerCase() : url
  }
  const keepOpened = (key: string, name: PullRequestName): void => {
    opened.delete(key)
    opened.set(key, name)
    if (opened.size > OPENED_KEPT) opened.delete(opened.keys().next().value!)
  }
  let looking: ReturnType<typeof setInterval> | undefined
  /** Pushes of a session's turn in the person's name: a server that refuses one tells only Git, through the platform. */
  const pushes = new Map<string, { id: string; who: Who; server: string; timer: ReturnType<typeof setTimeout> }>()
  /** What the organisation chose, as last heard. */
  let choice: Pick<RunnerPersonGit, 'identity' | 'required'> = { identity: 'bot', required: false }
  let servers: readonly RunnerPersonGitServer[] = []
  /** Whose key signs, as last heard, and whether anybody has had one: a platform that says so takes the word `signed` with a commit. */
  let signs: RunnerCommitSigning = NO_SIGNING
  let hasSigned = false
  const commits = createCommitBook({
    configDir: options.configDir,
    emit: options.emit,
    now,
    graceMs: GRACE_MS,
    repositoryAt(address) {
      const at = isActive() ? repositoryAt(servers, address, host) : repositoryAt(signs.servers, address, host)
      return at && { id: at.repository.id, server: nameOf(at.server) }
    },
    saysSigned: () => hasSigned,
  })

  /** What still happens there. */
  const used = (id: string): void => void places.get(id)?.then((place) => (place.usedAt = now()), () => undefined)
  const personIdOf = (who: Who): string | null => (who !== 'idle' && who.kind === 'person' ? who.id : null)
  const answerFor = async (who: Who, keptMs?: number): Promise<RunnerPersonGit | null> => {
    if (!options.isOn()) return null
    const answer = await connection.of(personIdOf(who), keptMs)
    if (answer) {
      choice = { identity: answer.identity, required: answer.required }
      servers = answer.servers
    }
    return answer
  }
  /** Null: nobody signs here. */
  const signingFor = async (who: Who, keptMs?: number): Promise<RunnerCommitSigning | null> => {
    const answer = signing.isOn() ? await signing.connection.of(signerId(who), keptMs) : null
    signs = answer ?? NO_SIGNING
    hasSigned = signs !== NO_SIGNING && (hasSigned || signs.organisation !== null || signs.person !== null)
    return answer
  }
  const isActive = (): boolean => options.isOn() && choice.identity !== 'bot'
  /** The organisation has a key: then whatever is committed here is signed. */
  const isSigning = (): boolean => signing.isOn() && signs.organisation !== null
  /** CTL-5: a Git server is asked before our bot pushes there. */
  const isChecking = (): boolean => options.isOn() && servers.some((server) => server.checksPushes)
  const hasFolders = (): boolean => isActive() || isChecking() || isSigning()
  /** Only what is in a person's name can have their own key. */
  const signerId = (who: Who): string | null => (isActive() && choice.identity === 'person' ? personIdOf(who) : null)

  function whoOf(sessionId: string): Who {
    const turn = turns.get(sessionId)
    if (!turn || (turn.endedAt !== null && now() - turn.endedAt > GRACE_MS)) return 'idle'
    return turn.person()
  }

  /** What holds at a server. Null: this is none of the workspace's servers that an organisation can choose for. */
  async function actingAt(who: Who, find: (servers: readonly RunnerPersonGitServer[]) => RunnerPersonGitServer | null | undefined): Promise<{ acting: Acting; server: RunnerPersonGitServer; answer: RunnerPersonGit } | null> {
    const answer = await answerFor(who)
    const server = answer && find(answer.servers)
    return answer && server ? { acting: decide(answer, server, who), server, answer } : null
  }
  /** Pushes go through the platform: in the person's name, or for our bot where the server is asked first. */
  const goesThrough = (acting: Acting, { checksPushes }: RunnerPersonGitServer): boolean => acting.as !== 'bot' || checksPushes === true
  const isGitHub = ({ provider }: RunnerPersonGitServer): boolean => provider === 'github'
  const gitHub = (servers: readonly RunnerPersonGitServer[]) => servers.find(isGitHub)
  const named = (name: string) => (servers: readonly RunnerPersonGitServer[]) => servers.find((server) => nameOf(server) === name)

  // ── the files ──────────────────────────────────────────────────────────────

  function write(place: Pick<Place, 'folder' | 'written'>, files: ReadonlyMap<string, string>): void {
    for (const [name, text] of files) {
      if (place.written.get(name) === text) continue
      place.written.set(name, text)
      const file = join(place.folder, name)
      writeFileSync(`${file}.new`, text, { mode: 0o600 })
      renameSync(`${file}.new`, file)
    }
  }

  /** The files that sign, and the lines that lead to them. */
  function signedIn(folder: string, answer: RunnerCommitSigning | null): ReturnType<typeof signingFiles> {
    const { organisation, person, servers, signers } = answer ?? NO_SIGNING
    const names = servers.flatMap((server): SignedNames[] => {
      const by = person && server.person ? { committer: server.person, publicKey: person.publicKey } : organisation && { committer: organisation, publicKey: organisation.publicKey }
      return by ? server.repositories.map((one) => ({ repositoryId: one.id, addresses: addressesOf(server, one, host), ...by })) : []
    })
    return signingFiles(names, signers, { folder, program: signing.program, socket: join(folder, SESSION_GIT_FILES.signing) })
  }

  function writeNames(place: Pick<Place, 'id' | 'folder' | 'hasHooks' | 'written'>, answer: RunnerPersonGit | null, signed: RunnerCommitSigning | null, who: Who): ActingAt[] {
    const at: ActingAt[] = []
    const held: HeldName[] = []
    const names = (answer?.servers ?? []).map((server): ServerNames => {
      const acting = decide(answer!, server, who)
      const hasAccount = server.checksPushes === true && acting.as === 'bot' && personIdOf(who) !== null && answer!.isHere && server.needs === null
      at.push({ ...shown(acting, server), ...(hasAccount ? { hasAccount } : {}) })
      const person = acting.as === 'bot' ? null : acting.person
      held.push({ server: nameOf(server), personId: personIdOf(who), email: (acting.as === 'bot' ? acting.beside : person)?.email ?? null, why: acting.as === 'bot' ? acting.why : null })
      return {
        remotes: remotesOf(server, host),
        person,
        beside: acting.as === 'bot' ? acting.beside : null,
        noCommit: acting.as === 'nobody' && !person ? refusalWords(acting.why, server.provider) : null,
        // refused ones too: the platform's address is where the reason is said
        repositories: !goesThrough(acting, server) ? [] : server.repositories.map((one) => ({ id: one.id, addresses: addressesOf(server, one, host) })),
        readsHere: server.readsHere === true,
      }
    })
    const { files, lines } = signedIn(place.folder, signed)
    // before the file that leads there
    write(place, files)
    write(place, namesFiles(names, answer?.pushBase ?? '', options.helper, place.folder, lines))
    const asksHooks = !place.hasHooks && names.some((n) => n.beside || n.noCommit)
    write(place, new Map([['command', commandFile(place.folder, asksHooks ? options.hooksDir() : null)]]))
    commits.names(place.id, held)
    return at
  }

  /** Writes the names again when it changed for whom a place works. */
  async function refresh(id: string): Promise<ActingAt[]> {
    const place = await places.get(id)
    if (!place) return []
    const who = place.who()
    const at = writeNames(place, await answerFor(who), await signingFor(who), who)
    const turn = turns.get(id)
    if (turn && who !== 'idle') turn.at = at
    return at
  }

  // ── what a command asks ────────────────────────────────────────────────────

  function credentialsOf(id: string, who: () => Who) {
    const refused = (message: string): CredentialAnswer => ({ error: 'unavailable', message })
    return {
      async forGit(protocol: string, gitHost: string, path: string | undefined): Promise<CredentialAnswer | null> {
        used(id)
        const worker = who()
        const answer = await answerFor(worker)
        const address = addressAsked(protocol, gitHost, path ?? '')
        const ours = repositoryOfOurs(answer?.pushBase ?? '', address)
        if (ours?.for !== 'read' && hasFolders()) commits.pushed()
        if (!answer) return null
        if (ours?.for === 'read') {
          // whoever works: a fetch that began before our bot's turn ends well
          return connection.read(ours.id).then((access) => ({ username: access.username, password: access.token }), (error) => refused(error instanceof PersonGitRefusal ? error.message : PLATFORM_AWAY))
        }
        if (answer.identity !== 'person' && !answer.servers.some((server) => server.checksPushes)) return null
        if (ours === undefined) {
          const server = serverAt(answer.servers, address, host)
          if (!server || !goesThrough(decide(answer, server, worker), server)) return null
          if (isGitHub(server)) {
            const repository = (path ?? '').replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '')
            if (!brokers.full.allows(repository)) return null
            return { username: 'x-access-token', password: tokenForRepository(await brokers.read.get(), repository) }
          }
          // our bot's access there could push as well, whichever repository it is asked for
          return server.readsHere ? refused(otherAddress(repositoryAt([server], address, host)?.repository.cloneUrl)) : null
        }
        const repositoryId = ours.id
        const server = answer.servers.find((one) => one.repositories.some((r) => r.id === repositoryId))
        if (!server) return refused(NOT_CONNECTED)
        const acting = decide(answer, server, worker)
        if (acting.as === 'nobody') {
          askFor(id, worker, server, answer.accountsPage, acting.why)
          return refused(refusalWords(acting.why, server.provider))
        }
        if (!goesThrough(acting, server)) return refused('Our bot pushes this straight to the Git server now. Push again.')
        try {
          const access = acting.as === 'person' ? await connection.push(acting.personId, repositoryId) : await connection.bot(writersOf(id, worker), repositoryId)
          pushBegins(id, worker, nameOf(server))
          return { username: access.username, password: access.token }
        } catch (error) {
          return refused(await wordsOf(id, worker, server, error, acting.as === 'bot'))
        }
      },
      /** A commit that the hooks refused, since it would have had our bot's name. */
      async commitRefused(): Promise<void> {
        const worker = who()
        const answer = await answerFor(worker)
        for (const server of answer?.servers ?? []) {
          const acting = decide(answer!, server, worker)
          if (acting.as === 'nobody' && !acting.person) askFor(id, worker, server, answer!.accountsPage, acting.why)
        }
      },
      /** Null: the token, as before. */
      async forGh(): Promise<CredentialAnswer | null> {
        const at = await actingAt(who(), gitHub)
        if (!at || !goesThrough(at.acting, at.server)) return null
        return { token: NO_TOKEN, host: host.host, enterprise: !host.isDotCom && !host.hostname.endsWith('.ghe.com'), config: join(options.root, sessionGitName(id), SESSION_GIT_FILES.gitHubConfig) }
      },
    }
  }

  /** Whose right to push counts for our bot. It throws in words. */
  function writersOf(id: string, who: Who): readonly string[] {
    const people = options.writersFor(id, who)
    if (people === null || people.length > BOT_PUSH_PEOPLE_MAX) throw new PersonGitRefusal('Nobody can say for whom this is pushed, and in this organisation everybody does only what they may do at the Git host. Nothing was pushed. Write a message in the chat to go on.')
    return people
  }

  /** The words of a refusal. One that an account would change is an ask, and what was known of the person is old. `isBots`: our bot would have done it. */
  async function wordsOf(id: string, who: Who, server: RunnerPersonGitServer, error: unknown, isBots = false): Promise<string> {
    if (error instanceof PersonGitRefusal && isBots) {
      const personId = error.isAccount ? personIdOf(who) : null
      if (personId) {
        connection.forget(personId)
        const next = await actingAt(who, named(nameOf(server)))
        if (next && isAccountNeed(next.server.needs as NobodyReason | null)) askFor(id, who, server, next.answer.accountsPage, next.server.needs as AccountNeed, true)
      }
      return error.message
    }
    if (!(error instanceof PersonGitRefusal)) return 'Nothing was done, in nobody\'s name: the platform could not be asked. Try again in a minute.'
    const personId = personIdOf(who)
    if (error.isAccount && personId) {
      connection.forget(personId)
      const next = await actingAt(who, named(nameOf(server)))
      if (next?.acting.as === 'nobody') askFor(id, who, server, next.answer.accountsPage, next.acting.why)
      else if (next?.acting.as === 'bot' && next.acting.why === 'not_linked') askFor(id, who, server, next.answer.accountsPage, 'not_linked')
      void refresh(id).catch(() => undefined)
    }
    return error.message
  }

  function pushBegins(id: string, who: Who, server: string): void {
    if (!turns.has(id)) return
    const key = `${id}\n${server}`
    clearTimeout(pushes.get(key)?.timer)
    const timer = setTimeout(() => void lookAfterPush(key), options.pushLookMs ?? PUSH_LOOK_MS)
    timer.unref?.()
    pushes.set(key, { id, who, server, timer })
  }

  /** Soon after a push began, and when its turn ends: the thread asks for the account that the server refused meanwhile. */
  async function lookAfterPush(key: string): Promise<void> {
    const push = pushes.get(key)
    const personId = push && personIdOf(push.who)
    if (!personId) return
    connection.forget(personId)
    const at = await actingAt(push.who, named(push.server)).catch(() => null)
    if (at?.acting.as !== 'nobody' || (at.acting.why !== 'ended' && at.acting.why !== 'sso')) return
    if (pushes.get(key) === push) pushes.delete(key)
    askFor(push.id, push.who, at.server, at.answer.accountsPage, at.acting.why)
    await refresh(push.id).catch(() => undefined)
  }

  function pushesEnd(id: string, look: boolean): void {
    for (const [key, push] of [...pushes]) {
      if (push.id !== id) continue
      clearTimeout(push.timer)
      void (look ? lookAfterPush(key) : Promise.resolve()).finally(() => pushes.get(key) === push && pushes.delete(key))
    }
  }

  function gitHubApiOf(id: string, folder: string, who: () => Who): GitHubApiSocket {
    return startGitHubApiSocket({
      path: join(folder, SESSION_GIT_FILES.gitHub),
      apiBase: host.apiBase,
      neverApproves: () => options.neverApproves?.(),
      async botOpens() {
        const at = await actingAt(who(), gitHub)
        return at !== null && at.acting.as === 'bot'
      },
      async token(use, { repository, pull }) {
        // our bot's turn by now, although `gh` began in another one: it has no token to do it with
        const refusal = use === 'merge' ? await options.mergeRefusal?.(id, who()) : undefined
        if (refusal) throw new Error(refusal)
        const at = await actingAt(who(), gitHub)
        if (use === 'merge' && at?.server.checksPushes) {
          const name = repository ?? (pull === undefined ? null : await nameOfNode(pull))
          await mayWriteAt(writersOf(id, who()), at.server, name === null ? null : `${host.webBase}/${name}`)
        }
        const access = await brokers[use === 'merge' || (at !== null && !goesThrough(at.acting, at.server)) ? 'full' : 'talk'].get()
        return repository ? tokenForRepository(access, repository) : access.token
      },
      async openPull(pull) {
        const { repository, ...rest } = pull
        const fullName = 'fullName' in repository ? repository.fullName : await nameOfNode(repository.nodeId)
        const opened = await open(id, who(), `${host.webBase}/${fullName}`, rest)
        if (!opened) throw new Error('Our bot opens pull requests for this session now. Run the command again.')
        return opened
      },
    })
  }

  /** Asks the server about these people; what the answer opens is not used. It throws in words. */
  async function mayWriteAt(people: readonly string[], server: RunnerPersonGitServer, remote: string | null): Promise<void> {
    const repository = remote === null ? undefined : repositoryAt([server], remote, host)?.repository
    if (!repository) throw new PersonGitRefusal(NOT_CONNECTED)
    await connection.bot(people, repository.id)
  }

  /** The repository with this id, or the one of the pull request with this id. */
  async function nameOfNode(id: string): Promise<string> {
    const response = await fetch(`${host.apiBase.replace(/\/v3$/, '')}/graphql`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `token ${(await brokers.talk.get()).token}`, 'user-agent': 'nexgile-runner' },
      body: JSON.stringify({ query: 'query($id: ID!) { node(id: $id) { ... on Repository { nameWithOwner } ... on PullRequest { repository { nameWithOwner } } } }', variables: { id } }),
      signal: AbortSignal.timeout(20_000),
    })
    const { data } = (await response.json()) as { data?: { node?: { nameWithOwner?: unknown; repository?: { nameWithOwner?: unknown } } | null } | null }
    const name = data?.node?.nameWithOwner ?? data?.node?.repository?.nameWithOwner
    if (typeof name !== 'string') throw new Error('GitHub did not say which repository this is. Try again.')
    return name
  }

  async function open(id: string, who: Who, remote: string, pull: Omit<PullToOpen, 'repository'>): Promise<RunnerPersonPull | null> {
    const at = await actingAt(who, (servers) => repositoryAt(servers, remote, host)?.server ?? serverAt(servers, remote, host))
    if (!at) return null
    const { acting, server } = at
    if (acting.as === 'bot') {
      const name = nameOfPull(shown(acting, server) as Extract<ActingAt, { as: 'bot' }>)
      if (name) keepOpened(openedBy(id, pull.head, pageOf(webOf(server, host))), name)
      return null
    }
    if (acting.as === 'nobody') {
      askFor(id, who, server, at.answer.accountsPage, acting.why)
      throw new Error(refusalWords(acting.why, server.provider))
    }
    const repository = repositoryAt([server], remote, host)?.repository
    if (!repository) throw new Error(NOT_CONNECTED)
    const head = branchOf(pull.head, repository.fullName.slice(0, repository.fullName.indexOf('/')))
    if (head === null) throw new Error('The branch of the pull request has to be in the repository itself, not in a fork of it.')
    try {
      const done = await connection.pull({ ...pull, userId: acting.personId, repositoryId: repository.id, head, ...(at.answer.takesByChat && turns.has(id) ? { isByChat: true } : {}) })
      keepOpened(pageOf(done.url), { as: 'person', name: acting.person.name })
      logEvent('git.person_pull', { result: 'ok', provider: server.provider, number: done.number })
      return done
    } catch (error) {
      logEvent('git.person_pull', { result: 'refused', provider: server.provider }, 'warn')
      throw new Error(await wordsOf(id, who, server, error))
    }
  }

  // ── what waits for an account ──────────────────────────────────────────────

  function tell(ask: AccountAsk, state: 'needed' | 'there'): void {
    logEvent('git.person_account', { state, provider: ask.provider, needs: ask.needs, sessionId: ask.sessionId })
    for (const listener of listeners) listener(ask, state)
  }

  /** `isBots`: what waits is a push of our bot. */
  function askFor(id: string, who: Who, server: RunnerPersonGitServer, page: string, why: Extract<Acting, { as: 'nobody' }>['why'], isBots = false): void {
    const personId = personIdOf(who)
    // only a session waits; who types into a shell reads the answer there
    if (!isAccountNeed(why) || !personId || !turns.has(id)) return
    const name = nameOf(server)
    const key = `${id}\n${name}`
    const before = waiting.get(key)
    const ask: AccountAsk = { sessionId: id, personId, provider: server.provider, host: name, needs: why, page, ...(isBots ? { isBots } : {}) }
    waiting.set(key, { ask, until: now() + LOOK_FOR_MS })
    if (before?.ask.personId !== personId || before.ask.needs !== why) tell(ask, 'needed')
    looking ??= setInterval(() => void look(), options.lookMs ?? LOOK_MS)
    looking.unref?.()
  }

  /** The person's own answer to `askFor`, seen at the platform. */
  async function look(): Promise<void> {
    for (const personId of new Set([...waiting.values()].map((w) => w.ask.personId))) connection.forget(personId)
    for (const [key, { ask, until }] of [...waiting]) {
      const who: GitTurnPerson = { kind: 'person', id: ask.personId }
      const answer = await answerFor(who).catch(() => null)
      const server = answer && named(ask.host)(answer.servers)
      if (waiting.get(key)?.ask !== ask) continue
      const isThere = ask.isBots ? answer?.isHere === true && (!server?.checksPushes || server.needs === null) : !!server && decide(answer, server, who).as === 'person'
      if (!isThere && now() < until && options.isOn()) continue
      waiting.delete(key)
      if (!isThere) continue
      await refresh(ask.sessionId).catch(() => undefined)
      tell(ask, 'there')
    }
    if (waiting.size === 0) {
      clearInterval(looking)
      looking = undefined
    }
  }

  // ── signatures ─────────────────────────────────────────────────────────────

  /** The keys that signed here: for each of them it is asked once at most. */
  const seen = new Set<string>()
  async function asksAgain(userId: string | null, again: () => Promise<unknown>): Promise<void> {
    signing.connection.forget(userId)
    await again().catch(() => undefined)
  }
  const signingSocketOf = (folder: string, who: () => Who, again: () => Promise<unknown>): Promise<LineSocket> => startSigningSocket({
    path: join(folder, SESSION_GIT_FILES.signing),
    async sign({ repository, commit }) {
      const userId = signerId(who())
      try {
        const signature = await signing.connection.sign({ userId, repositoryId: repository, commit })
        // another key signs since the settings were asked: from here on Git knows its signatures as good
        const by = verifySshSignature(signature, Buffer.from(commit, 'base64'))?.publicKey.split(' ')[1]
        if (by && !seen.has(by)) {
          seen.add(by)
          if (!signs.signers.some(({ publicKey }) => publicKey.split(' ')[1] === by)) await asksAgain(userId, again)
        }
        return signature
      } catch (error) {
        // the key is another one, or it is gone: with the settings of now the next try goes well
        if (error instanceof SigningRefusal && (error.reason === 'committer' || error.reason === 'no_key')) await asksAgain(userId, again)
        throw error
      }
    },
  })

  let own: Promise<Pick<Place, 'folder' | 'written' | 'sockets'>> | undefined
  /** The folder of `ownEnv`: no name, no way to a Git server, only what signs. It is made with the first key. */
  async function refreshOwn(): Promise<void> {
    if (!own && !isSigning()) return
    own ??= (async () => {
      const folder = join(options.root, sessionGitName(OWN))
      mkdirSync(folder, { recursive: true, mode: 0o700 })
      return { folder, written: new Map(), sockets: [await signingSocketOf(folder, () => ({ kind: 'nobody' }), refreshOwn)] }
    })()
    own.catch(() => (own = undefined))
    const place = await own
    const { files, lines } = signedIn(place.folder, await signingFor({ kind: 'nobody' }))
    write(place, files)
    write(place, namesFiles([], '', options.helper, place.folder, lines))
    write(place, new Map([[SESSION_GIT_FILES.command, commandFile(place.folder, null)]]))
  }

  // ── the folders ────────────────────────────────────────────────────────────

  async function make(id: string, who: () => Who, hasHooks: boolean): Promise<Place> {
    const folder = join(options.root, sessionGitName(id))
    emptyFolder(folder)
    const gh = join(folder, SESSION_GIT_FILES.gitHubConfig)
    mkdirSync(gh, { recursive: true, mode: 0o700 })
    writeFileSync(join(gh, 'config.yml'), `version: "1"\nhttp_unix_socket: ${join(folder, SESSION_GIT_FILES.gitHub)}\n`, { mode: 0o600 })
    writeFileSync(join(folder, SESSION_GIT_FILES.global), globalFile(options.homeDir, folder), { mode: 0o600 })
    const start = who()
    const written = new Map<string, string>()
    writeNames({ id, folder, hasHooks, written }, await answerFor(start), await signingFor(start), start)
    const gitHub = gitHubApiOf(id, folder, who)
    const signatures = await signingSocketOf(folder, who, () => refresh(id))
    // last: a sandbox takes the folder once this is in it
    const credentials = await startCredentialSocket({ path: join(folder, SESSION_GIT_FILES.credentials), broker: brokers.full, host, allowHttp: options.allowHttp, ...(options.hostTokens ? { hostTokens: options.hostTokens } : {}), person: credentialsOf(id, who) })
    return { id, folder, who, hasHooks, sockets: [gitHub, signatures, credentials], written, usedAt: now() }
  }

  async function ensure(id: string, who: () => Who, hasHooks: boolean): Promise<Place> {
    let place = places.get(id)
    if (!place) {
      place = make(id, who, hasHooks)
      places.set(id, place)
      place.catch(() => places.delete(id))
    }
    const made = await place
    made.usedAt = now()
    void tidy()
    return made
  }

  /** `isGone`: with its session. Otherwise the folder itself stays, which the session's agent has in view. */
  async function drop(id: string, isGone = false): Promise<void> {
    const place = places.get(id)
    places.delete(id)
    const made = await place?.catch(() => null)
    if (!made) return
    await Promise.all(made.sockets.map((socket) => socket.close()))
    // a folder of the same name may have been made meanwhile
    if (places.has(id)) return
    if (isGone) rmSync(made.folder, { recursive: true, force: true })
    else emptyFolder(made.folder)
  }

  async function tidy(): Promise<void> {
    if (places.size <= KEPT_FOLDERS) return
    const all = await Promise.all([...places.values()].map((p) => p.catch(() => null)))
    const resting = all.filter((p): p is Place => p !== null && p.id !== OTHER_COMMANDS && turns.get(p.id)?.endedAt !== null).sort((a, b) => a.usedAt - b.usedAt)
    for (const place of resting.slice(0, places.size - KEPT_FOLDERS)) await drop(place.id)
  }

  /** What commands of no session get: they read, and where a name is required they do nothing in another one. */
  const others = (): Who => (choice.required ? 'idle' : { kind: 'nobody' })

  let held = ''
  let isRenewed = false
  /** Asks what holds now; what was chosen since the last time holds in every folder. */
  async function follow(who: Who, keptMs?: number): Promise<void> {
    await answerFor(who, keptMs)
    // who made the first key and then sends a message expects signed commits of it: "no key" is asked again
    await signingFor(who, isSigning() ? undefined : NO_KEY_MS)
    const holds = JSON.stringify([isActive(), isChecking(), choice, isSigning(), signs.organisation])
    const isNew = holds !== held
    held = holds
    if (hasFolders() && !places.has(OTHER_COMMANDS)) {
      await ensure(OTHER_COMMANDS, others, true)
      // what was committed before the runner started anew
      void commits.look()
    } else if (isNew) await Promise.all([...places.keys()].map(refresh))
    if ((isActive() || isChecking()) && !isRenewed) {
      isRenewed = true
      await options.onFirst()
    }
    await refreshOwn()
    if (isNew && !hasFolders()) commits.clear()
  }

  // what an earlier run of the runner left
  rmSync(options.root, { recursive: true, force: true })
  mkdirSync(options.root, { recursive: true, mode: 0o700 })

  return {
    follow: () => follow({ kind: 'nobody' }).catch(() => undefined),
    async turnBegins(session: PersonGitSession) {
      turns.set(session.id, { person: session.person, place: session.place, endedAt: null, at: [] })
      try {
        await follow(session.person(), BEGINS_MS)
        if (!hasFolders()) return []
        commits.turnBegins(session.id, session.place())
        const place = await ensure(session.id, () => whoOf(session.id), session.hasHooks)
        place.hasHooks = session.hasHooks
        const at = await refresh(session.id)
        return isActive() || isChecking() ? at : []
      } catch (error) {
        logEvent('git.person_folder', { result: 'error', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'error')
        return []
      }
    },
    turnChanged(sessionId) {
      void refresh(sessionId).catch(() => undefined)
    },
    turnEnded(sessionId) {
      const turn = turns.get(sessionId)
      if (!turn) return
      turn.endedAt = now()
      pushesEnd(sessionId, true)
      if (hasFolders()) commits.turnEnded(sessionId, turn.place())
    },
    forget(sessionId) {
      turns.delete(sessionId)
      shells.delete(sessionId)
      commits.forget(sessionId)
      pushesEnd(sessionId, false)
      for (const [key, { ask }] of [...waiting]) if (ask.sessionId === sessionId) waiting.delete(key)
      void drop(sessionId, true)
      void drop(shellOf(sessionId), true)
    },
    commandEnv(sessionId, env) {
      return places.has(sessionId) ? sessionGitEnv(join(options.root, sessionGitName(sessionId)), env) : {}
    },
    onAsk(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    async shellOpened(sessionId, personId) {
      shells.set(sessionId, personId ? { kind: 'person', id: personId } : { kind: 'nobody' })
      await follow(shells.get(sessionId)!, BEGINS_MS).catch(() => undefined)
      if (!hasFolders()) return
      const id = shellOf(sessionId)
      await ensure(id, () => shells.get(sessionId) ?? 'idle', false)
      await refresh(id)
    },
    shellTyped(sessionId, personId) {
      const of = shells.get(sessionId)
      if (!of || of.kind === 'several' || (of.kind === 'person' ? of.id === personId : personId === null)) return
      shells.set(sessionId, { kind: 'several' })
      void refresh(shellOf(sessionId)).catch(() => undefined)
    },
    openedAs(by, { url, head, isBots }) {
      if (!isActive()) return null
      const page = pageOf(url)
      const known = opened.get(page)
      if (known) return known
      const id = 'sessionId' in by ? by.sessionId : handsOf(by.personId)
      for (const [key, name] of opened) if (key.startsWith(openedBy(id, head, '')) && page.startsWith(`${key.slice(openedBy(id, head, '').length)}/`)) return name
      // `gh` opens our bot's at GitHub itself
      const gitHubs = isBots ? turns.get(id)?.at.find((at) => at.provider === 'github') : undefined
      return gitHubs?.as === 'bot' ? nameOfPull(gitHubs) : null
    },
    openPull: (by, remote, pull) => ('sessionId' in by ? open(by.sessionId, whoOf(by.sessionId), remote, pull) : open(handsOf(by.personId), { kind: 'person', id: by.personId }, remote, pull)),
    async mayWrite(people, remote) {
      const answer = await answerFor({ kind: 'nobody' })
      const at = answer && (repositoryAt(answer.servers, remote, host)?.server ?? serverAt(answer.servers, remote, host))
      if (at?.checksPushes) await mayWriteAt(people, at, remote)
    },
    async handsOf(personId) {
      const who: GitTurnPerson = { kind: 'person', id: personId }
      const id = handsOf(personId)
      await follow(who, BEGINS_MS).catch(() => undefined)
      if (!hasFolders()) return {}
      await ensure(id, () => who, false)
      await refresh(id)
      return sessionGitEnv(join(options.root, sessionGitName(id)), process.env)
    },
    async ownEnv(env) {
      await follow({ kind: 'nobody' }).catch(() => undefined)
      const place = isSigning() ? await own?.catch(() => undefined) : undefined
      return place ? gitSettingsEnv(place.folder, env) : {}
    },
    stop() {
      clearInterval(looking)
      for (const { timer } of pushes.values()) clearTimeout(timer)
      pushes.clear()
      commits.stop()
      for (const id of [...places.keys()]) void drop(id)
      void own?.then(({ sockets }) => sockets.map((socket) => socket.close()), () => undefined)
    },
  }
}
