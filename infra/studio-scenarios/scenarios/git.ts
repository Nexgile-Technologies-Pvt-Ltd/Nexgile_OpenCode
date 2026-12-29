/**
 * A project in a folder of the company's own repository (docs/agents/git.md): each version is a commit, each push is a version, and where
 * both changed the same place a person decides. On the made-up GitHub of the local stack.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { digestPackage } from '@nexgile/agent-spec/release'
import type { StudioGitConnection } from '@nexgile/platform-client'
import { admin, editor, nobody, refusal, stranger, viewer } from '../people.ts'
import { must, same, short, type Kind, type Priority, type Scenario } from '../scenario.ts'
import { packageOf } from '../shelf.ts'
import { at, fixture, project, save, type TextFile } from '../studio.ts'
import { newest } from '../releasing.ts'
import { connect, connecting, connectionOf, folderFor, inClone, inStep, merge, push, repositoryId, requests, until } from '../git.ts'

const row = (id: string, kind: Kind, priority: Priority, title: string, steps: string, expected: string, run: () => Promise<string>): Scenario => ({ id, area: 'git', kind, priority, title, steps, expected, run, minutes: 4 })

const RULE = 'ontology/rules/refund-allowed.yaml'
const FLOW = 'workflows/refund.yaml'
const digestOf = async (files: readonly TextFile[]): Promise<string> => {
  const done = await digestPackage(packageOf(files))
  must(done.ok, 'these files are no package')
  return done.digest
}
const contentOf = (files: readonly TextFile[], path: string): string => files.find((file) => file.path === path)?.content ?? ''
/** A connected project that is in step. */
async function connected(more: object = {}, files = fixture('refund')): Promise<{ id: string; folder: string }> {
  const { id } = await project(files, undefined, editor()), folder = folderFor()
  await connect(id, folder, more)
  if (!('mode' in more)) await inStep(id, 1)
  return { id, folder }
}
const saving = async (id: string, path: string, from: string | RegExp, to: string, message = ''): Promise<number> => {
  const { version, files } = await newest(id), content = contentOf(files, path)
  must(content.replace(from, to) !== content, `${path} has no ${from}`)
  const { status, body, text } = await save(await editor(), id, version, [{ path, content: content.replace(from, to) }], { message })
  must(status === 200, `saving answered ${status} ${short(text)}`)
  return body.version.version
}
const pushing = async (id: string, folder: string, path: string, from: string | RegExp, to: string, message?: string, justBefore?: () => Promise<unknown>): Promise<string> => push({ [`${folder}/${path}`]: contentOf((await newest(id)).files, path).replace(from, to) }, message, justBefore)
const versionOf = async (id: string, version: number) => {
  for (const end = Date.now() + 75_000; ;) {
    const now = await newest(id)
    if (now.version >= version) return now
    must(Date.now() < end, `version ${version} did not come within 75 seconds`)
    await Bun.sleep(500)
  }
}
const deciding = async (id: string, body: object, who = editor()) => (await who).ask(await at(id, '/git/decide'), { method: 'POST', body })
const stopped = (id: string, code: string): Promise<StudioGitConnection> => until(id, `it stops with ${code}`, ({ problem }) => problem?.code === code)

export default [
  row('GIT-001', 'Data integrity', 'P0', 'Versions are commits, byte for byte', 'Connect a project with its history, save four versions with sentences, and clone the repository. Work out the digest of the folder.', 'There is a commit for each version, with its sentence. The folder has the same digest as the project in Studio.', async () => {
    const { id } = await project(fixture('refund'), undefined, editor()), folder = folderFor()
    for (let n = 1; n <= 4; n++) await saving(id, FLOW, /^title: .*$/m, `title: Refund a customer ${n}`, `Title ${n}`)
    await connect(id, folder, { history: true })
    await inStep(id, 5)
    const { files } = await newest(id)
    const [subjects, digest] = await inClone(async (git, clone) => {
      const paths = git('ls-files', folder).split('\n').map((path) => path.slice(folder.length + 1))
      const there = paths.filter((path) => files.some((file) => file.path === path)).map((path) => ({ path, content: readFileSync(join(clone, folder, path), 'utf8') }))
      return [git('log', '--format=%s', '--', folder).split('\n'), await digestOf(there)] as const
    })
    same(subjects.slice(0, 4), ['Title 4', 'Title 3', 'Title 2', 'Title 1'], 'the commits')
    same(digest, await digestOf(files), 'the digest')
    return `${subjects.length} commits, the same digest`
  }),
  row('GIT-002', 'Function', 'P0', 'A push is a version', 'Push a change of a rule by hand, with three commits at once. Push something beside the folder.', 'Within a minute there is one new version with the first line of the newest commit. The push beside the folder makes none.', async () => {
    const { id, folder } = await connected(), began = performance.now()
    await pushing(id, folder, RULE, /5000\.00/g, '4000.00', 'A lower limit\n\nBecause of the new policy.')
    const { files, version } = await versionOf(id, 2), ms = performance.now() - began
    same([version, contentOf(files, RULE).includes('4000.00')], [2, true], 'the version')
    const { versions } = await (await viewer()).take<{ versions: Array<{ madeBy: string; message: string }> }>(await at(id, '/versions'))
    same([versions[0]!.madeBy, versions[0]!.message], ['git', 'A lower limit'], 'who made it')
    await push({ [`${folder}-beside/README.md`]: 'Not a package' })
    await (await editor()).take(await at(id, '/git/look'), { method: 'POST' })
    await inStep(id, 2)
    same((await newest(id)).version, 2, 'after a push beside the folder')
    return `after ${(ms / 1000).toFixed(1)} s`
  }),
  row('GIT-003', 'Concurrency', 'P0', 'Both change something at the same time', 'Save a new title in Studio and push another limit at the same moment.', 'Studio gets a version with both, and Git a commit on top. Nothing is lost.', async () => {
    const { id, folder } = await connected()
    await pushing(id, folder, RULE, /5000\.00/g, '4000.00', undefined, () => saving(id, FLOW, /^title: .*$/m, 'title: From Studio'))
    const now = await until(id, 'both are joined', ({ state, version }) => state === 'in_step' && (version ?? 0) >= 3)
    const { files } = await newest(id)
    must(contentOf(files, FLOW).includes('title: From Studio') && contentOf(files, RULE).includes('4000.00'), 'a change is lost in Studio')
    await inClone((_, clone) => must(readFileSync(join(clone, folder, FLOW), 'utf8').includes('title: From Studio') && readFileSync(join(clone, folder, RULE), 'utf8').includes('4000.00'), 'a change is lost in Git'))
    return `joined as version ${now.version}`
  }),
  row('GIT-004', 'Data integrity', 'P0', 'Both change the same place', 'Set the limit to 3,000 in Studio and to 4,000 in Git. Decide with an old commit, then as viewer, then for Git.', 'Nothing is written over: the project stops and shows both values. Only the right decision about what is there now counts.', async () => {
    const { id, folder } = await connected()
    let now = await connectionOf(id)
    // when Studio's commit was there first, the push came after it, and there is nothing to decide: once more
    for (let time = 1; time <= 3 && now.state !== 'stopped'; time++) {
      const { version } = await newest(id)
      await pushing(id, folder, FLOW, /^title: .*$/m, `title: From Git ${time}`, undefined, () => saving(id, FLOW, /^title: .*$/m, `title: From Studio ${time}`))
      now = await until(id, 'it has seen both', (seen) => seen.state === 'stopped' || (seen.state === 'in_step' && (seen.version ?? 0) >= version + 2))
    }
    const { problem } = await stopped(id, 'both_changed')
    must(problem!.conflicts?.length, 'it does not say which place')
    must(contentOf((await newest(id)).files, FLOW).includes('From Studio'), 'Studio was written over')
    const what = { commit: problem!.commit, version: problem!.version, take: 'git' }
    refusal(await deciding(id, { ...what, commit: '0'.repeat(40) }), 409, 'an old commit')
    refusal(await deciding(id, what, viewer()), 403, 'a viewer')
    same((await deciding(id, what)).status, 200, 'the decision')
    await until(id, 'it goes on', ({ state }) => state === 'in_step')
    must(contentOf((await newest(id)).files, FLOW).includes('title: From Git'), 'the decision was not followed')
    return `${problem!.conflicts!.length} place, decided for Git`
  }),
  row('GIT-005', 'Security', 'P0', 'A key never gets into Git', 'Save a version with something that looks like a key of a cloud in a skill. Then one without it.', 'The project stops and names the file and the line. No commit has the key. The next version goes on.', async () => {
    const { id, folder } = await connected(), key = `AKIA${'Z7Q4X2M9K3B8T6W1'}`
    const { version, files } = await newest(id), skill = files.find(({ path }) => path.endsWith('SKILL.md')) ?? { path: 'agents/letter-reader.yaml', content: contentOf(files, 'agents/letter-reader.yaml') }
    const put = async (base: number, content: string) => must((await save(await editor(), id, base, [{ path: skill.path, content }])).status === 200, 'it was not saved')
    await put(version, `${skill.content}\n# aws_access_key_id = ${key}\n# aws_secret_access_key = wJalrXUtnFEMIK7MDENGbPxRfiCYzzzzzzzzzzzz\n`) // gitleaks:allow: a test value, not a secret (OPS-05)
    const { problem } = await stopped(id, 'secret')
    same(problem!.files?.[0]?.path, skill.path, 'the file')
    await put(version + 1, `${skill.content}\n# Nothing secret here\n`)
    await inStep(id, version + 2)
    await inClone((git) => must(!git('log', '-p', '--', folder).includes(key), 'the key is in a commit'))
    return `${problem!.files![0]!.path}, line ${problem!.files![0]!.line}`
  }),
  row('GIT-006', 'Function', 'P1', 'Pull requests', 'Connect a project with pull requests, save another version, merge the request, and save one more.', 'The first two versions are in one request. After the merge they are on the branch, and the next version opens another request.', async () => {
    const { id, folder } = await connected({ mode: 'pull_request' })
    const { request } = await until(id, 'a request is open', (now) => now.state === 'waiting' && now.request !== null)
    await saving(id, FLOW, /^title: .*$/m, 'title: The second')
    await until(id, 'the second version is in it', (now) => now.request?.version === 2)
    await merge(request!.number)
    await inStep(id, 2)
    await inClone((_, clone) => must(readFileSync(join(clone, folder, FLOW), 'utf8').includes('title: The second'), 'the branch does not have it'))
    await saving(id, FLOW, /^title: .*$/m, 'title: The third')
    const next = await until(id, 'another request', (now) => now.request?.version === 3 && now.request.open)
    must(next.request!.number !== request!.number, 'it is the same request')
    must((await requests()).some(({ number, state }) => number === next.request!.number && state === 'open'), 'GitHub has no such request')
    return `requests ${request!.number} and ${next.request!.number}`
  }),
  row('GIT-007', 'Resilience', 'P1', 'A folder that is deleted, and files that nobody can read', 'Delete the folder in Git and decide for Studio. Then push a file that is no text, and repair it.', 'The project is never emptied. The folder comes back. The file is named, and the repair is taken.', async () => {
    const { id, folder } = await connected(), before = (await newest(id)).files.length
    await push({ [folder]: null }, 'Away with it')
    const { problem } = await stopped(id, 'folder_gone')
    same((await newest(id)).files.length, before, 'the files in Studio')
    same((await deciding(id, { commit: problem!.commit, version: problem!.version, take: 'studio' })).status, 200, 'the decision')
    await until(id, 'it is back', ({ state }) => state === 'in_step')
    await push({ [`${folder}/${FLOW}`]: new Uint8Array([0xff, 0xfe, 0, 1, 2]) }, 'Broken')
    const broken = await stopped(id, 'not_readable')
    same(broken.problem!.files?.[0]?.path, FLOW, 'the file')
    await pushing(id, folder, FLOW, /^title: .*$/m, 'title: Repaired')
    await until(id, 'the repair is taken', ({ state }) => state === 'in_step')
    must(contentOf((await newest(id)).files, FLOW).includes('title: Repaired'), 'the repair is not in Studio')
    return `${before} files stayed`
  }),
  row('GIT-008', 'Security', 'P0', 'Who may connect, and where', 'Editor and viewer try to connect and disconnect. Globex and somebody without a session look and connect. Connect folders with "..", ".git", a backslash, one that another project has, one inside it, and a repository that there is not.', 'The people are refused with 403, 404 or 401. Each wrong place is refused with a reason.', async () => {
    const { id, folder } = await connected(), other = (await project(fixture('smallest'), undefined, editor())).id
    for (const who of [editor(), viewer()]) {
      refusal(await connecting(other, { folder: folderFor() }, who), 403, 'connecting')
      refusal(await (await who).ask(await at(id, '/git'), { method: 'DELETE' }), 403, 'disconnecting')
    }
    refusal(await connecting(other, { folder: folderFor() }, stranger()), 404, 'Globex connects')
    refusal(await (await stranger()).ask(await at(id, '/git')), 404, 'Globex looks')
    refusal(await nobody().ask(await at(id, '/git')), 401, 'nobody looks')
    for (const wrong of ['../x', 'a/../b', '.git/x', 'a\\b', '/etc', 'a//b', 'x'.repeat(201), 'a\u202Eb']) refusal(await connecting(other, { folder: wrong }), 400, short(wrong, 20))
    for (const branch of ['a b', '..', '-x', 'x.lock', '']) refusal(await connecting(other, { folder: folderFor(), branch }), 400, `the branch "${branch}"`)
    for (const taken of [folder, `${folder}/inside`, folder.split('/')[0]!]) refusal(await connecting(other, { folder: taken }), 409, taken)
    refusal(await (await admin()).ask(await at(other, '/git'), { method: 'PUT', body: { repositoryId: crypto.randomUUID(), folder: 'x' } }), [400, 404], 'an unknown repository')
    return '24 requests refused'
  }),
  row('GIT-009', 'Function', 'P1', 'Disconnecting and connecting again', 'Disconnect a project, change it in Studio, and connect it with the same folder again. Decide for Studio.', 'The files stay in both places. The second time a person is asked, because the two differ, and then both are the same.', async () => {
    const { id, folder } = await connected()
    same((await (await admin()).ask(await at(id, '/git'), { method: 'DELETE' })).status, 204, 'disconnecting')
    await saving(id, FLOW, /^title: .*$/m, 'title: Alone')
    await inClone((_, clone) => must(readFileSync(join(clone, folder, FLOW), 'utf8').length > 0, 'the files in Git are gone'))
    await connect(id, folder)
    const { problem } = await stopped(id, 'both_have_package')
    same((await deciding(id, { commit: problem!.commit, version: problem!.version, take: 'studio' })).status, 200, 'the decision')
    await inStep(id, 2)
    await inClone((_, clone) => must(readFileSync(join(clone, folder, FLOW), 'utf8').includes('title: Alone'), 'Git does not have the files of Studio'))
    must((await connectionOf(id)).repository.id === (await repositoryId()), 'another repository')
    return 'asked once, then in step'
  }),
] satisfies Scenario[]
