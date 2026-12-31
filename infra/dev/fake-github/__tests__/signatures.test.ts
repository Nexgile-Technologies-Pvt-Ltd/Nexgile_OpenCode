/** PRQ-7: what the fake GitHub says of signed commits, against signatures that the platform's own code makes (signatures.ts). */
import { spawnSync } from 'node:child_process'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { commitIdOf, withSignature } from '@nexgile/shared/git/commit-text'
import { makeSshKey, signSsh } from '@nexgile/shared/git/ssh-signature'
import { signAppJwt } from '../keys.ts'
import { gitEnv } from '../repos.ts'
import { startFakeGitHub, type FakeGitHub } from '../server.ts'

setDefaultTimeout(30_000)

const FULL = 'acme-dev/specs-demo'
let fake: FakeGitHub
let token: string
const [key, other] = [makeSshKey(), makeSshKey()]
const MACHINE = 'signer@acme.test'

const dev = async (path: string, body?: unknown) => {
  const res = await fetch(`${fake.apiUrl}/_dev/${path}`, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) })
  return { status: res.status, body: (await res.json()) as Record<string, any> }
}
const git = (args: string[], input?: Buffer): Buffer => spawnSync('git', args, { cwd: fake.state.gitDir(FULL), env: gitEnv(), input }).stdout
let made = 0
function commit(committer: string, pair: typeof key | null = key, change: (raw: Buffer) => Buffer = (raw) => raw): string {
  const at = `${1_800_000_000 + ++made} +0000`
  const parent = fake.state.sha(FULL, 'main')!
  const tree = git(['rev-parse', `${parent}^{tree}`]).toString().trim()
  const text = Buffer.from(`tree ${tree}\nparent ${parent}\nauthor A <a@acme.test> ${at}\ncommitter C <${committer}> ${at}\n\nchange ${made}\n`)
  const raw = change(pair === null ? text : withSignature(text, signSsh(pair, text)))
  const sha = git(['hash-object', '-t', 'commit', '-w', '--stdin'], raw).toString().trim()
  expect(sha).toBe(commitIdOf(raw))
  return sha
}
const api = async (path: string, method = 'GET', body?: unknown) => {
  const res = await fetch(`${fake.apiUrl}/repos/${FULL}${path}`, { method, headers: { authorization: `token ${token}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  return { status: res.status, body: (await res.json()) as any }
}
const reasonOf = (sha: string) => fake.state.signatures.verification(sha, git(['cat-file', 'commit', sha])).reason

beforeAll(async () => {
  fake = await startFakeGitHub({ port: 0, webhookSecret: 'signatures-secret', webhookTarget: 'http://127.0.0.1:9/' })
  const jwt = signAppJwt(fake.privateKeyPem, { iss: fake.appId }, Math.floor(Date.now() / 1000))
  token = ((await (await fetch(`${fake.apiUrl}/app/installations/1001/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}` } })).json()) as { token: string }).token
})
afterAll(() => fake.stop())

describe('verified, or why not', () => {
  test('the key and the address of the same account', async () => {
    expect(reasonOf(commit(MACHINE))).toBe('no_user')
    expect((await dev('signing/acme-signer', { addresses: [MACHINE] })).status).toBe(200)
    const early = commit(MACHINE)
    expect(reasonOf(early)).toBe('unknown_key')
    expect((await dev('signing/acme-signer', { keys: [`${key.publicKey} nexgile@acme-dev`] })).body).toEqual({ login: 'acme-signer', addresses: [MACHINE], keys: [key.publicKey] })
    expect(reasonOf(early)).toBe('valid')
    expect(reasonOf(commit('owner@acme.test'))).toBe('bad_email')
    expect(reasonOf(commit(MACHINE, other))).toBe('unknown_key')
    // somebody else's key for an address that GitHub knows from its people
    await dev('signing/acme-owner', { keys: [other.publicKey] })
    expect(reasonOf(commit('OWNER@acme.test', other))).toBe('valid')
    expect(reasonOf(commit(MACHINE, other))).toBe('bad_email')
  })

  test('a text that was changed after it was signed, and one that nobody signed', () => {
    expect(reasonOf(commit(MACHINE, key, (raw) => Buffer.from(raw.toString().replace('change', 'chance'))))).toBe('invalid')
      expect(reasonOf(git(['rev-parse', 'main']).toString().trim())).toBe('unsigned')
  })

  test('what was verified once stays verified; a new commit is not', async () => {
    const before = commit(MACHINE)
    expect(reasonOf(before)).toBe('valid')
    await dev('signing/acme-signer', { keys: [] })
    expect([reasonOf(before), reasonOf(commit(MACHINE))]).toEqual(['valid', 'unknown_key'])
    await dev('signing/acme-signer', { keys: [key.publicKey] })
  })

  test('a key that is none', async () => {
    expect((await dev('signing/acme-signer', { keys: ['ssh-ed25519 nothing'] })).status).toBe(422)
    expect((await dev('signing/acme-signer', { keys: 'x' })).status).toBe(400)
    expect((await fetch(`${fake.apiUrl}/_dev/signing/acme-signer`, { method: 'DELETE' })).status).toBe(405)
    expect((await dev('signing/acme-signer')).body.keys).toEqual([key.publicKey])
  })
})

describe('where it is told', () => {
  test('one commit, and a list of them, with what was signed', async () => {
    const sha = commit(MACHINE)
    const one = (await api(`/git/commits/${sha}`)).body
    expect(one.verification).toMatchObject({ verified: true, reason: 'valid', signature: expect.stringContaining('BEGIN SSH SIGNATURE'), payload: expect.stringMatching(/^tree [0-9a-f]{40}\n[^]*\n\nchange \d+\n$/) })
    const list = (await api(`/commits?sha=${sha}&per_page=5`)).body as any[]
    expect(list.map((c) => c.commit.verification.reason).slice(0, 2)).toEqual(['valid', 'unsigned'])
  })

  test('a commit that GitHub makes is signed by GitHub', async () => {
    const head = fake.state.sha(FULL, 'main')!
    const tree = (await api(`/git/commits/${head}`)).body.tree.sha
    const commitThere = await api('/git/commits', 'POST', { message: 'by the App', tree, parents: [head] })
    expect([commitThere.status, commitThere.body.verification.verified]).toEqual([201, true])
    const file = await api('/contents/signed.txt', 'PUT', { message: 'a file', content: Buffer.from('x\n').toString('base64') })
    expect([file.status, file.body.commit.verification.reason]).toEqual([201, 'valid'])
  })
})

describe('a branch that wants signed commits', () => {
  test('a pull request with one that is not verified is not merged, by either way to ask', async () => {
    const open = async (branch: string, sha: string) => {
      expect((await api('/git/refs', 'POST', { ref: `refs/heads/${branch}`, sha })).status).toBe(201)
      const made = await api('/pulls', 'POST', { title: branch, head: branch, base: 'main' })
      expect(made.status).toBe(201)
      return made.body as { number: number; node_id: string }
    }
    const byGraph = async (id: string) => (await (await fetch(`${fake.apiUrl}/graphql`, { method: 'POST', headers: { authorization: `bearer ${token}` }, body: JSON.stringify({ query: 'mutation($id: ID!) { mergePullRequest(input: {pullRequestId: $id}) { pullRequest { merged } } }', variables: { id } }) })).json()) as any
    expect((await dev(`repos/${FULL}/rulesets`, { rulesets: [{ name: 'main', rules: ['required_signatures'] }] })).status).toBe(200)
    const bad = await open('unsigned', commit(MACHINE, null))
    const refused = await api(`/pulls/${bad.number}/merge`, 'PUT', {})
    expect([refused.status, refused.body.message]).toEqual([405, expect.stringContaining('Commits must have verified signatures.')])
    expect(JSON.stringify(await byGraph(bad.node_id))).toContain('Commits must have verified signatures.')
    const good = await open('signed', commit(MACHINE))
    expect((await api(`/pulls/${good.number}/merge`, 'PUT', {})).body.merged).toBe(true)
    // without the rule the first one is merged too
    await dev(`repos/${FULL}/rulesets`, { rulesets: [] })
    expect((await byGraph(bad.node_id)).data.mergePullRequest.pullRequest.merged).toBe(true)
  })
})
