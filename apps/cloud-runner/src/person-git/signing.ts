/**
 * PRQ-7, the runner's half: whose key signs the commits of a workspace (`POST /internal/v1/runner/commit-signing`), and one signature
 * (`…/sign`), docs/cloud/signed-commits.md. The platform signs, and no private key comes here. What is kept in the config folder is
 * public: whose name and which public half the organisation has.
 *
 * A signature waits for a platform that does not answer, for up to `SIGN_WAIT_MS`. Then the commit is not made: one without its
 * signature could not be taken back once it is pushed.
 */
import { join } from 'node:path'
import { COMMIT_SIGNING_ROUTE, RunnerCommitSigning, RunnerSignature, SIGN_REFUSALS, type RunnerSignRequest, type SignRefusal } from '@nexgile/platform-client/internal'
import { PlatformApiError, type PlatformApi } from '../platform-api.ts'
import { ANSWER_MS, createAnswers } from './answers.ts'

export const SIGNING_FILE = 'commit-signing.json'
/** `git-sign-nexgile` waits a little longer than this. */
export const SIGN_WAIT_MS = 60_000
const PAUSES_MS = [250, 1_000, 2_000, 4_000]

/** Nobody has a key here. */
export const NO_SIGNING: RunnerCommitSigning = { organisation: null, person: null, servers: [], signers: [] }

/** Why a commit got no signature; the message is for whoever reads the output of the command. */
export class SigningRefusal extends Error {
  override readonly name = 'SigningRefusal'
  constructor(readonly reason: SignRefusal | 'away' | 'limit', message: string) {
    super(message)
  }
}

const SAID: Record<SignRefusal | 'limit' | 'away', string> = {
  not_here: 'This repository is not one of this workspace, so nothing is signed for it.',
  not_a_commit: 'Only commits are signed here, and only ones that have no signature yet.',
  committer: 'The committer of this commit is not the account whose key signs here. Commit again, without another committer (GIT_COMMITTER_NAME and GIT_COMMITTER_EMAIL, or a setting of the command).',
  no_key: 'The key that signs commits here was changed or taken away just now. Commit again.',
  limit: 'This workspace signed as many commits as it may in one hour, so this one was not made. Commit again later, and do not leave the signature out.',
  away: 'Nexgile did not answer for a minute. Commits are signed here, so this one was not made. Commit again in a while, and do not leave the signature out.',
}
export const signingRefusal = (reason: keyof typeof SAID): SigningRefusal => new SigningRefusal(reason, SAID[reason])

export interface SigningConnection {
  /** Null: nothing is known, as the platform never answered. */
  of(personId: string | null, keptMs?: number): Promise<RunnerCommitSigning | null>
  forget(personId: string | null): void
  /** Throws a `SigningRefusal`. */
  sign(commit: RunnerSignRequest): Promise<string>
}

export interface SigningConnectionOptions {
  /** With a short timeout: a turn waits for it. */
  api: PlatformApi
  /** Without a second try: `sign` tries again itself. */
  signApi: PlatformApi
  token: () => string
  configDir: string
  now?: () => number
  answerMs?: number
  waitMs?: number
  sleep?: (ms: number) => Promise<unknown>
}

export function createSigningConnection({ api, signApi, token, configDir, now = Date.now, answerMs = ANSWER_MS, waitMs = SIGN_WAIT_MS, sleep = (ms) => Bun.sleep(ms) }: SigningConnectionOptions): SigningConnection {
  const answers = createAnswers<RunnerCommitSigning>({
    ask: (userId) => api.call({ method: 'POST', route: COMMIT_SIGNING_ROUTE, token: token(), body: { userId }, schema: RunnerCommitSigning }).catch((error: unknown) => {
      // a platform from before this
      if (error instanceof PlatformApiError && error.status === 404) return NO_SIGNING
      throw error
    }),
    schema: RunnerCommitSigning,
    file: join(configDir, SIGNING_FILE),
    choiceIn: ({ organisation }) => JSON.stringify(organisation),
    ofNobody: (answer) => ({ ...answer, person: null, servers: answer.servers.map((server) => ({ ...server, person: null })) }),
    event: 'git.signing_choice',
    now,
    answerMs,
  })
  return {
    ...answers,
    async sign(commit) {
      const until = now() + waitMs
      for (let tries = 0; ; tries++) {
        try {
          return (await signApi.call({ method: 'POST', route: `${COMMIT_SIGNING_ROUTE}/sign`, token: token(), body: commit, schema: RunnerSignature })).signature
        } catch (error) {
          if (error instanceof PlatformApiError && error.status !== null && error.status < 500) {
            throw signingRefusal(error.status === 429 ? 'limit' : SIGN_REFUSALS.find((reason) => reason === error.code) ?? 'no_key')
          }
          const pause = PAUSES_MS[Math.min(tries, PAUSES_MS.length - 1)]!
          if (now() + pause >= until) throw signingRefusal('away')
          await sleep(pause)
        }
      }
    },
  }
}
