/**
 * PRQ-7: the check on the page. It signs an empty commit with a key, pushes it to a branch of its own in a repository that an Owner or
 * Admin chose, asks the Git server whether the commit is verified there, and deletes the branch.
 *
 * - The commit changes no file, and says `[skip ci]`, which GitHub Actions, GitLab and the others leave alone. No branch that exists
 *   is touched, and no pull request is opened.
 * - The branch is `nexgile/signing-check-<seconds>-<random>`. When the service ends in the middle, the next check of the repository
 *   deletes what is left of it after ten minutes.
 * - What the server says of the key is kept with it and shown on the page, until somebody checks again or commits of workspaces say more
 *   (jobs.ts). That a branch was refused or nobody answered is told once: it says nothing about the key.
 */
import { randomBytes } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { SigningCheck } from '@nexgile/platform-client'
import { commitIdOf, readCommit, withSignature } from '@nexgile/shared/git/commit-text'
import type { AppDeps } from '../../../http/deps.ts'
import { ApiError } from '../../../http/errors.ts'
import type { GitObject } from '../../../specs/code-imports/git-objects.ts'
import { GitObjects } from '../../../specs/code-imports/git-objects.ts'
import { fetchObjects, GitFetchError, lsRefs, type GitRemote } from '../../../specs/repo-sync/git-fetch.ts'
import { deleteRef, personOf, pushCommit } from '../../../specs/repo-sync/git-push.ts'
import { HostAway } from '../person/hosts.ts'
import type { Meta, Who } from '../person/service.ts'
import { PersonRefusal } from '../person/words.ts'
import { remoteOf, saysSignatures, signaturesAt, type SignatureSaid } from './hosts.ts'
import type { KeyRow } from './service.ts'
import { signedRepository, type SignedRepository } from './workspace.ts'

const BRANCH = 'refs/heads/nexgile/signing-check-'
const LEFT_AFTER_SECONDS = 600
/** A server shows a commit some moments after it took it. */
const ASKS = 6
const ASK_AGAIN_MS = 700
const SAID_MAX = 300

const MESSAGE = 'Is this commit verified here?\n\nNexgile made this empty commit to ask that, and deletes its branch at once.\n\n[skip ci]\n'

/** Writes what a server said to the key, if it is still the key for the account it was said of. */
export async function keepCheck(tx: OrgTx, key: Pick<KeyRow, 'id' | 'signerEmail'>, baseUrl: string, check: SigningCheck): Promise<void> {
  await tx.named('git.signing.keep_check')`
    update commit_signing_keys set checks = checks || ${{ [baseUrl]: check }}::jsonb where org_id = ${tx.orgId} and id = ${key.id} and signer_email is not distinct from ${key.signerEmail}
      and coalesce(checks->${baseUrl}::text->>'at', '') <= ${check.at}`
}

export async function checkSigning(deps: AppDeps, who: Who, ask: { keyId: string; repositoryId: string }, meta: Meta): Promise<SigningCheck> {
  const { commitSigning: signing, db, logger } = deps
  const { orgId } = who
  const { key, repository } = await db.withOrg(
    orgId,
    async (tx) => {
      const { key, next } = await signing.keysOf(tx, null)
      return { key: [key, next].find((k) => k?.id === ask.keyId.toLowerCase()) ?? null, repository: await signedRepository(tx, deps.personGit.gitHubUrl(), ask.repositoryId.toLowerCase()) }
    },
    { userId: who.userId, name: 'git.signing.check' },
  )
  if (!key) throw new ApiError('not_found', 'This key does not sign here any more.')
  if (!repository) throw new ApiError('not_found', 'This repository is not connected any more.')
  const signed = async (text: Uint8Array) => {
    const signature = await db.withOrg(orgId, (tx) => signing.sign(tx, key, text), { userId: who.userId, name: 'git.signing.check_sign' })
    if (signature === null) throw new ApiError('not_found', 'This key does not sign here any more.')
    return withSignature(text, signature)
  }
  const answer = await asked(deps, orgId, repository, key, signed)
  const check: SigningCheck = { at: new Date(deps.now()).toISOString(), doubt: null, said: null, ...answer }
  await db.withOrg(
    orgId,
    async (tx) => {
      if (check.result !== 'refused' && check.result !== 'away') await keepCheck(tx, key, repository.baseUrl, check)
      await deps.auditSink.record(
        {
          action: 'git.signing_checked', orgId, actor: { type: 'user', id: who.userId }, target: { type: 'commit_signing_key', id: key.id }, outcome: 'success',
          details: { provider: repository.provider, repository_id: repository.id, result: check.result, doubt: check.doubt }, ...meta,
        },
        tx,
      )
    },
    { userId: who.userId, name: 'git.signing.check_keep' },
  )
  logger.info('Signed commit checked at the Git server', { event: 'git.signing_checked', org_id: orgId, provider: repository.provider, result: check.result, doubt: check.doubt })
  return check
}

type Answer = Pick<SigningCheck, 'result'> & Partial<Pick<SigningCheck, 'doubt' | 'said'>>

async function asked(deps: AppDeps, orgId: string, repository: SignedRepository, key: KeyRow, signed: (text: Uint8Array) => Promise<Buffer>): Promise<Answer> {
  let remote: GitRemote
  try {
    remote = await remoteOf(deps, orgId, repository)
    const refs = await lsRefs(remote, ['HEAD', BRANCH])
    await clean(deps, remote, refs.filter((r) => r.name.startsWith(BRANCH)))
    const head = refs.find((r) => r.name === 'HEAD')?.sha
    // the first branch of an empty repository would be its default branch
    if (head === undefined) return { result: 'refused', said: 'The repository has no commit yet. Choose one that has.' }
    const parent = (await fetchObjects(remote, [head], { filter: 'tree:0' })).get(head)
    const tree = parent?.type === 'commit' ? readCommit(parent.content)?.tree : undefined
    if (tree === undefined) throw new GitFetchError('bad_answer', 'The Git server left out the commit.')
    const by = `${personOf({ name: key.signerName!, email: key.signerEmail! })} ${Math.floor(deps.now() / 1000)} +0000`
    const commit = await signed(Buffer.from(`tree ${tree}\nparent ${head}\nauthor ${by}\ncommitter ${by}\n\n${MESSAGE}`))
    const objects = new GitObjects()
    const sha = objects.add('commit', commit)
    return await onBranch(deps, orgId, repository, remote, sha, [...objects.made.values()])
  } catch (err) {
    return answerOf(err)
  }
}

async function onBranch(deps: AppDeps, orgId: string, repository: SignedRepository, remote: GitRemote, sha: string, objects: readonly GitObject[]): Promise<Answer> {
  const ref = `${BRANCH}${Math.floor(deps.now() / 1000)}-${randomBytes(4).toString('hex')}`
  const pushed = await pushCommit(remote, { ref, before: null, after: sha, objects })
  if (!pushed.done) return { result: 'refused', said: pushed.said.slice(0, SAID_MAX) }
  try {
    if (!saysSignatures(repository.provider)) return { result: 'unsaid' }
    let said: SignatureSaid | null = null
    for (let n = 0; n < ASKS && said === null; n++) {
      if (n > 0) await Bun.sleep(ASK_AGAIN_MS)
      said = (await signaturesAt(deps, orgId, repository, [sha])).get(sha) ?? null
    }
    // GitLab says of a signature that it cannot read what it says of none
    return said ?? { result: 'unverified', doubt: 'other' }
  } finally {
    await clean(deps, remote, [{ name: ref, sha }], 0)
  }
}

/** Deletes branches of checks; one that stays is deleted by the next check. */
async function clean(deps: AppDeps, remote: GitRemote, refs: ReadonlyArray<{ name: string; sha: string }>, leftAfterSeconds = LEFT_AFTER_SECONDS): Promise<void> {
  for (const { name, sha } of refs) {
    const since = Number(name.slice(BRANCH.length).split('-')[0])
    if (!Number.isSafeInteger(since) || since + leftAfterSeconds > Math.floor(deps.now() / 1000)) continue
    try {
      const gone = await deleteRef(remote, { ref: name, at: sha })
      if (!gone.done) deps.logger.warn('The branch of a check of signed commits was not deleted', { event: 'git.signing_check_left', branch: name })
    } catch (err) {
      deps.logger.warn('The branch of a check of signed commits was not deleted', { event: 'git.signing_check_left', branch: name, detail: err instanceof Error ? err.name : 'error' })
    }
  }
}

/** Why there is no answer, in words of ours. */
function answerOf(err: unknown): Answer {
  if (err instanceof HostAway) return { result: 'away' }
  if (err instanceof PersonRefusal) return { result: 'refused', said: err.message.slice(0, SAID_MAX) }
  if (!(err instanceof GitFetchError)) throw err
  if (err.reason === 'refused' || err.reason === 'not_found') return { result: 'refused', said: 'The organisation\'s connection may not push to this repository.' }
  return { result: 'away' }
}
