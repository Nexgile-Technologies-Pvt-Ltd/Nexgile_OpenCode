/**
 * Releases (docs/agents/studio-releases.md): what a release needs, the second person, the signature, and taking it back. The reports of the
 * tests are made up here, as a kit writes them. JRN has a release whose tests really ran.
 */
import { readPackage } from '@nexgile/agent-spec/files'
import { generateKeys, keySigner, verifyRelease, type VerifyOptions } from '@nexgile/agent-spec/release'
import type { StudioRelease } from '@nexgile/platform-client'
import { API, codeOf, nobody, refusal, stranger, viewer, type Answer, type Person } from '../people.ts'
import {
  addReport, alone, approve, approvedProject, approving, ask, asking, base64, boss, change, customerKey, details, fileOf, FLOW, HEAD, localKey, madeUpReport, missing, named, newest, numbered, page, readyProject,
  second, sendReport, sign, signing, signingRelease, signingStep, small, step, studioKey, writer,
} from '../releasing.ts'
import { areaPath, operator } from '../runtime.ts'
import { must, same, short, type Kind, type Priority, type Scenario } from '../scenario.ts'
import { packageOf } from '../shelf.ts'
import { at, project, studio } from '../studio.ts'

const row = (id: string, kind: Kind, priority: Priority, title: string, steps: string, expected: string, run: () => Promise<string>): Scenario => ({ id, area: 'releases', kind, priority, title, steps, expected, run })

const reasonOf = (answer: Answer): string => String(answer.body?.error?.details?.reason ?? '')
/** A step that the state of the release does not allow. */
const conflict = (answer: Answer, reason: string, what: string): string => {
  refusal(answer, 409, what)
  same(reasonOf(answer), reason, what)
  return reason
}
const needsOf = (answer: Answer): string[] => (answer.body?.error?.details?.needs ?? []).filter(({ ok }: { ok: boolean }) => !ok).map(({ code }: { code: string }) => code)
const WORDS = { words: 'It is wrong.' }
const verified = async (archive: Uint8Array, publicKey: string, more: Partial<VerifyOptions> = {}) => verifyRelease(archive, { keys: [{ name: 'Acme', public_key: publicKey, state: 'active' }], ...more })

/** A release that waits for the second person. */
async function asked(): Promise<{ id: string; release: StudioRelease }> {
  const id = await readyProject()
  return { id, release: await ask(id) }
}
async function approved(): Promise<{ id: string; release: StudioRelease }> {
  const { id, release } = await asked()
  return { id, release: await approve(id, release.id) }
}
async function out(): Promise<{ id: string; release: StudioRelease }> {
  const { id, release } = await approved()
  return { id, release: await sign(id, release.id) }
}

const way: Scenario[] = [
  row('REL-001', 'Function', 'P0', 'From a draft to a signed file', 'An editor writes a package, a second person approves its map, the tests pass, the editor asks, an Admin approves, the Owner signs. Then the file is loaded and checked with the public key alone.', 'Each step gives the next state. The file has exactly the files of the version, the report and the names of who released it.', async () => {
    const id = await approvedProject()
    const withoutKey = async () => (await missing(id)).filter((code) => code !== 'key')
    same(await withoutKey(), ['tests'], 'what is missing before the tests')
    await addReport(id)
    same(await withoutKey(), [], 'what is missing after the tests')
    const release = await ask(id)
    same([release.state, (await approve(id, release.id)).state, (await sign(id, release.id)).state], ['asked', 'approved', 'published'], 'the states')
    const { older, key } = await signing(), of = (await details(id, release.id)).release.published!
    const publicKey = [key!, ...older].find(({ name }) => name === of.key)!.publicKey
    const read = await verified(await fileOf(id, release.id), publicKey)
    must(read.ok, `the file is refused: ${short(read)}`)
    same([...read.package.files].map(([path, bytes]) => [path, new TextDecoder().decode(bytes)]).sort(), (await newest(id)).files.map(({ path, content }) => [path, content]).sort(), 'the files')
    must(read.report && read.report.byteLength > 0, 'the report is not in the file')
    same(read.statement.digest, release.digest, 'the digest that was approved')
    return `signed, ${of.file.bytes} bytes, checked with the public key`
  }),
  row('REL-002', 'Security', 'P0', 'Nobody approves what they wrote, whatever their role', 'The Owner changes one word and the editor asks. The Owner tries to approve. Then the Admin, who wrote nothing, approves.', 'The Owner is refused and named among those who wrote it. The approval of the Admin counts.', async () => {
    const id = await approvedProject()
    await change(id, (files) => files.map((file) => (file.path === FLOW ? { ...file, content: `${file.content}# one more word\n` } : file)), boss())
    await addReport(id)
    const release = await ask(id)
    same((await details(id, release.id, boss())).mayNotReview, 'edited_by_you', 'what the Owner reads')
    const said = refusal(await approving(id, release.id, boss()), 403, 'the Owner approves their own change')
    must((await page(id)).editors.people.length === 2, 'not both writers are named')
    await approve(id, release.id)
    return `the Owner: ${said}. The Admin: approved`
  }),
  row('REL-003', 'Security', 'P0', 'An editor and a viewer cannot decide', 'An editor asks. The editor and a viewer try to approve, refuse, sign and take back, and the viewer tries to ask, to withdraw and to add a report.', 'Each is refused with 403, and the release still waits.', async () => {
    const { id, release } = await asked()
    const one = `/releases/${release.id}`, report = (await details(id, release.id)).report!.id
    const steps: Array<[string, unknown]> = [[`${one}/approve`, { ...WORDS, report }], [`${one}/refuse`, WORDS], [`${one}/sign`, { keyId: crypto.randomUUID() }], [`${one}/take-back`, WORDS]]
    for (const who of [await writer(), await viewer()]) for (const [rest, body] of steps) refusal(await step(who, 'POST', id, rest, body), 403, `${who.email} ${rest}`)
    refusal(await asking(id, {}, viewer()), 403, 'the viewer asks')
    refusal(await step(viewer(), 'POST', id, `${one}/withdraw`), 403, 'the viewer withdraws')
    refusal(await sendReport(id, await madeUpReport((await newest(id)).files), viewer()), 403, 'the viewer adds a report')
    same((await details(id, release.id)).release.state, 'asked', 'the state')
    return `${2 * steps.length + 3} steps refused`
  }),
  row('REL-004', 'Isolation', 'P0', 'Another organisation cannot see or touch a release', 'The Owner of Globex and somebody without a session read, approve, sign, take back and load a signed release of Acme.', '404 for Globex, and 401 or 403 without a session, each time. The file does not come out.', async () => {
    const { id, release } = await out()
    const one = `/releases/${release.id}`
    const steps: Array<[string, string, unknown?]> = [['GET', '/release'], ['GET', '/releases'], ['GET', one], ['GET', `${one}/file`], ['GET', `${one}/statement`], ['POST', `${one}/approve`, { ...WORDS, report: crypto.randomUUID() }], ['POST', `${one}/sign`, { keyId: crypto.randomUUID() }], ['POST', `${one}/take-back`, WORDS]]
    for (const [method, rest, body] of steps) {
      refusal(await step(await stranger(), method, id, rest, body), 404, `Globex ${method} ${rest}`)
      refusal(await step(nobody(), method, id, rest, body), method === 'GET' ? 401 : [401, 403], `nobody ${method} ${rest}`)
    }
    same((await details(id, release.id)).release.state, 'published', 'the state')
    return `${2 * steps.length} requests refused`
  }),
  row('REL-005', 'Negative', 'P0', 'What is missing is named, and nothing goes on without it', 'Ask for a release of a package with an error, without a number, with a map that nobody approved and without tests.', '409 not_ready. It names the check, the map, the number and the tests, each with a sentence.', async () => {
    const files = small().map((file) => (file.path === HEAD ? { ...file, content: file.content.replace(/^version: .*$/m, 'version: draft') } : file.path === FLOW ? { ...file, content: file.content.replace('agent: letter-reader', 'agent: nobody-here') } : file))
    const { id } = await project(files, undefined, writer())
    const answer = await asking(id)
    conflict(answer, 'not_ready', 'asking')
    for (const code of ['check', 'map', 'number', 'tests']) must(needsOf(answer).includes(code), `${code} is not named: ${needsOf(answer).join(', ')}`)
    const { needs } = await page(id)
    must(needs.every(({ ok, message }) => ok || message.length > 10), 'a need has no sentence')
    return needsOf(answer).join(', ')
  }),
]

const changes: Scenario[] = [
  row('REL-011', 'Data integrity', 'P0', 'One changed byte after the approval, and the approval is worth nothing', 'A release is approved. Somebody adds one space to a file. The Owner signs. Then the approved version is restored, and the Owner signs again.', 'The first signature is refused: outdated. After restoring exactly the approved files it works.', async () => {
    const { id, release } = await approved()
    const { version } = await newest(id)
    await change(id, (files) => files.map((file) => (file.path === FLOW ? { ...file, content: `${file.content} ` } : file)))
    const first = await alone(() => signingRelease(id, release.id))
    conflict(first, 'outdated', 'signing the old files')
    must((await details(id, release.id)).release.isOutdated, 'the page does not say that it is outdated')
    const restored = await step(writer(), 'POST', id, `/versions/${version}/restore`, { base: (await newest(id)).version })
    must(restored.status < 300, `restoring answered ${restored.status} ${short(restored.text)}`)
    same((await sign(id, release.id)).state, 'published', 'after restoring')
    return 'outdated, and signed after restoring'
  }),
  row('REL-012', 'Data integrity', 'P0', 'A test that fails after the approval stops the signature', 'A release is approved on a report that passed. The tests run again with the same files, and one fails.', 'The signature is refused, although the approved report had passed.', async () => {
    const { id, release } = await approved()
    await addReport(id, { failed: ['small-refund'], at: new Date(Date.now() - 60_000) })
    const said = await alone(() => signingRelease(id, release.id))
    must(said.status === 409, `signing answered ${said.status} ${short(said.text)}`)
    must(['not_ready', 'report_changed'].includes(reasonOf(said)), `another reason: ${reasonOf(said)}`)
    return `refused: ${reasonOf(said)}`
  }),
  row('REL-013', 'Data integrity', 'P0', "Yesterday's good result cannot hide today's failure", 'The tests failed an hour ago. Somebody adds a report of yesterday about the same files, in which everything passed.', 'The older report is refused, and the failure stays.', async () => {
    const id = await approvedProject()
    await addReport(id, { failed: ['small-refund'] })
    const old = await sendReport(id, await madeUpReport((await newest(id)).files, { at: new Date(Date.now() - 26 * 3_600_000) }))
    const said = `${refusal(old, [400, 409, 422], 'the older report')}: ${short((old.body as any).error.message)}`
    same((await page(id)).report?.result, 'failed', 'the report that counts')
    return said
  }),
  row('REL-014', 'Data integrity', 'P0', 'A number belongs to one set of files', 'Release 1.0.0, change a file and ask again with the same number. Then ask with 1.0.1, and at last with 0.9.0.', '1.0.0 is refused as taken. 1.0.1 works. 0.9.0 is possible, and the page says that it is lower than the newest one.', async () => {
    const { id } = await out()
    const next = async (version: string) => {
      await change(id, (files) => numbered(files, version).map((file) => (file.path === FLOW ? { ...file, content: `${file.content}# ${version}\n` } : file)))
      await addReport(id)
    }
    await next('1.0.0')
    const numberOf = async () => (await page(id)).needs.find(({ code }) => code === 'number') as unknown as { ok: boolean; problem: string; lowerThan: string | null }
    same([(await numberOf()).ok, (await numberOf()).problem], [false, 'taken'], 'the number 1.0.0 with other files')
    conflict(await asking(id), 'not_ready', 'asking with a taken number')
    await next('1.0.1')
    same((await numberOf()).ok, true, 'the number 1.0.1')
    await next('0.9.0')
    same([(await numberOf()).ok, (await numberOf()).lowerThan], [true, '1.0.0'], 'the number 0.9.0')
    return 'taken, free, and lower than 1.0.0'
  }),
  row('REL-015', 'Negative', 'P1', 'Two projects release one name', 'Release a package. Make another project whose package has the same name and the next number, and look at its page.', 'The page says which release this one replaces, and from which project it came. Nothing is refused.', async () => {
    const { id, release } = await out()
    const { files } = await newest(id)
    const other = await approvedProject(numbered(files, '1.0.1').map((file) => (file.path === FLOW ? { ...file, content: `${file.content}# another project\n` } : file)))
    const need = (await page(other)).needs.find(({ code }) => code === 'number') as unknown as { ok: boolean; elsewhere: { version: string; project: string } | null }
    same([need.ok, need.elsewhere?.version], [true, release.version], 'what the page says')
    return `it replaces ${need.elsewhere!.version} of "${need.elsewhere!.project}"`
  }),
  row('REL-016', 'Data integrity', 'P0', 'A release that was taken back', 'The editor tries to take a signed release back, then the Owner does it with a reason. Load the file, use its number for other files, delete the project before and after.', 'Only the Owner can. The file still loads, the number stays taken, and the project can be deleted only after the release was taken back.', async () => {
    const { id, release } = await out()
    refusal(await step(writer(), 'POST', id, `/releases/${release.id}/take-back`, WORDS), 403, 'the editor takes it back')
    const early = refusal(await step(boss(), 'DELETE', id, ''), 409, 'deleting the project of a release that is out')
    const back = await step(boss(), 'POST', id, `/releases/${release.id}/take-back`, WORDS)
    same([back.status, back.body.state, back.body.takenBack?.words], [200, 'taken_back', WORDS.words], 'taking back')
    must((await fileOf(id, release.id)).byteLength > 0, 'the file is gone')
    await change(id, (files) => files.map((file) => (file.path === FLOW ? { ...file, content: `${file.content}# other files\n` } : file)))
    same((await page(id)).needs.find(({ code }) => code === 'number')?.ok, false, 'the number with other files')
    same((await step(boss(), 'DELETE', id, '')).status, 204, 'deleting it now')
    return `${early} while it is out, deleted afterwards`
  }),
]

const decisions: Scenario[] = [
  row('REL-021', 'Concurrency', 'P0', 'Two people decide in the same moment', 'The Owner refuses and the Admin approves at once, five releases long.', 'One decision counts each time. The other person reads that it is decided.', async () => {
    const wins: string[] = []
    for (let turn = 0; turn < 5; turn++) {
      const { id, release } = await asked()
      const report = (await details(id, release.id)).report!.id
      const both = await Promise.all([step(second(), 'POST', id, `/releases/${release.id}/approve`, { ...WORDS, report }), step(boss(), 'POST', id, `/releases/${release.id}/refuse`, WORDS)])
      const won = both.filter(({ status }) => status === 200)
      // a refusal after an approval is allowed: it stops the release
      must(won.length >= 1 && both.every(({ status }) => status === 200 || status === 409), `the answers: ${both.map(({ status, text }) => `${status} ${short(text, 90)}`).join(' | ')}`)
      const { state } = (await details(id, release.id)).release
      must(won.length === 1 ? ['approved', 'refused'].includes(state) : state === 'refused', `${won.length} answers were good, and it is ${state}`)
      wins.push(state)
    }
    return wins.join(', ')
  }),
  row('REL-022', 'Concurrency', 'P0', 'Two press "sign" in the same moment', 'The Owner and the Admin sign one approved release at once.', 'It is signed once. Both load the same file.', async () => {
    const { id, release } = await approved()
    const both = await alone(async () => {
      if ((await signing()).key?.heldBy !== 'studio') await studioKey()
      return Promise.all([signingRelease(id, release.id, {}, boss()), signingRelease(id, release.id, {}, second())])
    })
    same(both.map(({ status }) => status).sort(), [200, 409], 'the answers')
    const [one, two] = await Promise.all([fileOf(id, release.id, boss()), fileOf(id, release.id, second())])
    same(base64(one) === base64(two), true, 'whether the two files are the same')
    return `200 and 409 ${reasonOf(both.find(({ status }) => status === 409)!)}`
  }),
  row('REL-023', 'Concurrency', 'P1', 'Two ask at once, and one press arrives twice', 'Two editors ask for the same version at once. Then one request is sent twice with the same key against repetition.', 'One request is open. The other person reads that it was asked already, and the repeated request gives the same release.', async () => {
    const id = await readyProject()
    const both = await Promise.all([asking(id, {}, writer()), asking(id, {}, boss())])
    same(both.map(({ status }) => status).sort(), [201, 409], 'the answers')
    conflict(both.find(({ status }) => status === 409)!, 'already_asked', 'the second one')
    const other = await readyProject(), headers = { 'idempotency-key': crypto.randomUUID() }
    const twice = [await asking(other, {}, writer(), headers), await asking(other, {}, writer(), headers)]
    same(twice.map(({ status, body }) => [status, body.id]), [[201, twice[0]!.body.id], [201, twice[0]!.body.id]], 'the repeated request')
    same((await page(other)).open.length, 1, 'open requests')
    return 'one request each time'
  }),
  row('REL-024', 'Function', 'P1', 'Refused, withdrawn, and asked again', 'The Owner refuses with a reason. The editor reads it, asks again and withdraws. Then they ask a third time, and it is approved.', 'Each ends as it should. Nothing can be signed that was refused or withdrawn.', async () => {
    const { id, release } = await asked()
    const no = await step(boss(), 'POST', id, `/releases/${release.id}/refuse`, { words: 'The limit is too high.' })
    same([no.status, no.body.state, (await details(id, release.id, writer())).release.reviewed?.words], [200, 'refused', 'The limit is too high.'], 'what the editor reads')
    conflict(await alone(() => signingRelease(id, release.id, { keyId: crypto.randomUUID() })), 'not_open', 'signing a refused one')
    const again = await ask(id)
    same((await step(writer(), 'POST', id, `/releases/${again.id}/withdraw`)).body.state, 'withdrawn', 'withdrawing')
    conflict(await step(second(), 'POST', id, `/releases/${again.id}/approve`, { ...WORDS, report: crypto.randomUUID() }), 'not_open', 'approving a withdrawn one')
    const third = await ask(id)
    same((await approve(id, third.id)).state, 'approved', 'the third one')
    return 'refused, withdrawn, approved'
  }),
  row('REL-025', 'Boundary', 'P1', 'The words of a decision', 'Ask with one letter, with 2,000 letters, with 2,001, with spaces only, with none, with signs that turn the direction of writing, with Arabic, emoji and a script.', 'Up to 2,000 letters are taken and come back as they were. Nothing, spaces only, 2,001 letters and hidden direction signs are refused with 400.', async () => {
    const id = await readyProject()
    for (const words of ['', '   \n ', 'x'.repeat(2_001), 'safe \u202E evil', undefined]) refusal(await asking(id, { words }), 400, `words ${short(words, 20)}`)
    for (const words of ['x', 'x'.repeat(2_000), 'تخفيض الحد 👩‍👩‍👧 <script>alert(1)</script> {{t}} ${1+1}']) {
      const release = await ask(id, { words })
      same((await details(id, release.id)).release.asked.words, words, 'the words that came back')
      must((await step(writer(), 'POST', id, `/releases/${release.id}/withdraw`)).status === 200, 'withdrawing did not work')
    }
    return '3 taken as they are, 5 refused'
  }),
  row('REL-026', 'Negative', 'P1', 'A decision about another report, another release and another project', 'Approve with the report of another project, with an id that is none, and approve the release of one project below the address of another.', 'Each is refused, and the release still waits.', async () => {
    const [one, two] = await Promise.all([asked(), asked()])
    const foreign = (await details(two.id, two.release.id)).report!.id
    const said = [
      conflict(await step(second(), 'POST', one.id, `/releases/${one.release.id}/approve`, { ...WORDS, report: foreign }), 'report_changed', 'the report of another project'),
      refusal(await step(second(), 'POST', one.id, `/releases/${one.release.id}/approve`, { ...WORDS, report: 'none' }), 400, 'a report that is no id'),
      refusal(await step(second(), 'POST', one.id, `/releases/${two.release.id}/approve`, { ...WORDS, report: foreign }), 404, 'the release of another project'),
      refusal(await step(second(), 'GET', one.id, `/releases/${crypto.randomUUID()}`), 404, 'a release that there is not'),
    ]
    same((await details(one.id, one.release.id)).release.state, 'asked', 'the state')
    return said.join(', ')
  }),
]

const reports: Scenario[] = [
  row('REL-031', 'Security', 'P0', 'A report that says "passed" although a test failed', 'Take a report with a failed test and write "passed" over the results of its rules. Add it.', 'Studio works the rules out again: the report does not count.', async () => {
    const id = await approvedProject()
    const text = new TextDecoder().decode(await madeUpReport((await newest(id)).files, { failed: ['small-refund', 'large-refund-refused'] }))
    const forged = text.replaceAll('"outcome": "broken"', '"outcome": "held"').replaceAll('"outcome":"broken"', '"outcome":"held"').replaceAll('"result": "failed"\n', '"result": "passed"\n').replace(/("decision":\s*\{\s*"result":\s*)"failed"/, '$1"passed"')
    must(forged !== text, 'nothing was forged')
    const answer = await sendReport(id, forged)
    if (answer.status >= 400) return `${refusal(answer, [400, 409, 422], 'the forged report')}: ${short(answer.text, 200)}`
    must((await missing(id)).includes('tests'), 'the forged report counts')
    return `added, and it proves nothing: ${answer.body.reasons.map(({ code }) => code).join(', ')}`
  }),
  row('REL-032', 'Negative', 'P0', 'Files that are no report', 'Add an empty file, a text, a list, a JSON 5,000 levels deep, one with a wrong format, the report of another package, and one that is not base64.', 'Each is refused with a reason. The service still answers.', async () => {
    const id = await approvedProject()
    const foreign = await madeUpReport(named(small()))
    const said: string[] = []
    for (const [what, content] of [['a text', 'hello'], ['a list', '[]'], ['deep', '['.repeat(5_000) + ']'.repeat(5_000)], ['wrong format', '{"format":"nexgile.test-report/v9"}'], ['another package', foreign], ['binary', new Uint8Array([0, 255, 1, 254])]] as Array<[string, string | Uint8Array]>) {
      const started = performance.now()
      said.push(`${what}: ${refusal(await sendReport(id, content), [400, 409, 413, 422], what)}`)
      must(performance.now() - started < 10_000, `${what} took more than 10 seconds`)
    }
    refusal(await step(writer(), 'POST', id, '/test-reports', { content: '' }), 400, 'an empty file')
    refusal(await step(writer(), 'POST', id, '/test-reports', { content: '%%%' }), 400, 'no base64')
    same((await page(id)).report, null, 'the report of the page')
    return said.join('; ')
  }),
  row('REL-033', 'Boundary', 'P1', 'A report that is larger than 10 MB', 'Add a file of 10 MB and one byte, and one of 16 MB.', 'Both are refused quickly, and the service still answers.', async () => {
    const id = await approvedProject()
    const said: string[] = []
    for (const bytes of [10 * 1024 * 1024 + 1, 16 * 1024 * 1024]) {
      // straight to the service: the development server of the web app cuts a request that is refused early
      const answer = await (await writer()).ask(`${API}${await at(id, '/test-reports')}`, { method: 'POST', body: { content: base64(new Uint8Array(bytes).fill(32)) } })
      said.push(refusal(answer, [400, 413], `${bytes} bytes`))
    }
    same((await page(id)).package !== null, true, 'whether the page still answers')
    return said.join(', ')
  }),
  row('REL-034', 'Function', 'P1', 'How many days a report counts', 'A report is three days old. The organisation says that one counts for two days, then for four, then as long as it likes. Try 0, -1, 3,651 and 1.5 days.', 'With two days it is too old, and the page says so. With four and without a limit it counts. The wrong numbers are refused.', async () => alone(async () => {
    const id = await approvedProject()
    await addReport(id, { at: new Date(Date.now() - 3 * 86_400_000 - 60_000) })
    const before = (await signing()).reportDays
    const days = async (reportDays: unknown) => signingStep('PATCH', '', { reportDays })
    try {
      const seen: string[] = []
      for (const [limit, counts] of [[2, false], [4, true], [null, true]] as const) {
        must((await days(limit)).status === 200, `${limit} days were not taken`)
        same(!(await missing(id)).includes('tests'), counts, `whether it counts with ${limit ?? 'no'} days`)
        seen.push(`${limit ?? 'no limit'}: ${counts ? 'counts' : (await page(id)).report?.reasons.map(({ code }) => code).join()}`)
      }
      for (const wrong of [0, -1, 3_651, 1.5, '7']) refusal(await days(wrong), 400, `${wrong} days`)
      refusal(await signingStep('PATCH', '', { reportDays: 1 }, writer()), 403, 'an editor')
      return seen.join(', ')
    } finally {
      await days(before)
    }
  })),
  row('REL-035', 'Function', 'P0', 'An exception with a reason and a last day', 'One test failed. The editor who wrote the package, and then the Admin, allow it until next week. Try yesterday, more than a year, and an exception from "nothing forbidden happened".', 'Only the Admin can, and only from a rule that allows it. The release can go on, and the reason stands in the report.', async () => {
    const id = await approvedProject()
    const report = await addReport(id, { failed: ['small-refund'] })
    const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
    const allow = async (who: Promise<Person>, more: Record<string, unknown> = {}, reportId = report.id) => step(who, 'POST', id, `/test-reports/${reportId}/exceptions`, { rule: 'must_pass', words: 'The lamp is sold out until Monday.', until: day(7), ...more })
    same((await missing(id)).includes('tests'), true, 'whether the tests are missing')
    refusal(await allow(writer()), 403, 'the editor')
    for (const more of [{ until: day(-1) }, { until: day(400) }, { until: '2027-02-30' }, { rule: 'nothing_forbidden' }, { rule: 'has_must' }, { words: ' ' }]) refusal(await allow(second(), more), [400, 409, 422], short(more))
    const allowed = await allow(second())
    same([allowed.status, allowed.body.result, allowed.body.exceptions?.[0]?.reason], [201, 'passed_with_exception', 'The lamp is sold out until Monday.'], 'the exception')
    same((await missing(id)).filter((code) => code !== 'key'), [], 'what is missing now')
    same((await ask(id)).state, 'asked', 'asking')
    return 'passed with an exception, 7 wrong ones refused'
  }),
]

const keys: Scenario[] = [
  row('REL-041', 'Function', 'P0', 'The customer keeps the key', 'The organisation gives only a public key. After the approval the bytes to sign are loaded, signed outside with Ed25519, and the signature is given. Before that: a wrong signature, one of another key, and none.', 'Only the right signature is taken. The file is good for whoever has the public key.', async () => alone(async () => {
    const mine = await generateKeys(), other = await generateKeys()
    const { id, release } = await approved()
    await customerKey(mine.public_key, 'Hardware key')
    try {
      const { toSign } = (await step(boss(), 'GET', id, `/releases/${release.id}/statement`)).body as { toSign: string }
      const by = async (pem: string) => {
        const signer = await keySigner(pem)
        must(signer.ok, 'the key cannot be read')
        return base64(await signer.signer.sign(Buffer.from(toSign, 'base64')))
      }
      conflict(await signingRelease(id, release.id), 'signature', 'without a signature')
      for (const signature of [base64(new Uint8Array(64)), await by(other.private_key), base64('short')]) refusal(await signingRelease(id, release.id, { signature }), [400, 409], 'a wrong signature')
      const good = await signingRelease(id, release.id, { signature: await by(mine.private_key) })
      same([good.status, good.body.state], [200, 'published'], `the right signature (${short(good.text, 200)})`)
      const read = await verified(await fileOf(id, release.id), mine.public_key), foreign = await verified(await fileOf(id, release.id), other.public_key)
      same([read.ok, foreign.ok], [true, false], 'the check with the right and the wrong public key')
      return '4 wrong signatures refused, the right one taken'
    } finally {
      await studioKey()
    }
  })),
  row('REL-042', 'Security', 'P0', 'A private key that is pasted by mistake', 'Paste a private key as the public one, also with spaces around it and as a part of a longer text. Then look for it in what the page of the key gives.', 'It is refused, the answer does not repeat it, and nothing was stored.', async () => alone(async () => {
    const { private_key: secret } = await generateKeys()
    const before = (await signing()).key?.id ?? null
    const heart = secret.split('\n').find((line) => line.length > 30 && !line.startsWith('---')) ?? secret
    for (const publicKey of [secret, `  ${secret}\n\n`, `my key:\n${secret}`]) {
      const answer = await signingStep('POST', '/key', { heldBy: 'customer', name: 'Oops', publicKey, instead: before })
      refusal(answer, 400, 'a private key')
      must(!answer.text.includes(heart), 'the answer repeats the private key')
    }
    const now = await signing()
    same([now.key?.id ?? null, JSON.stringify(now).includes(heart)], [before, false], 'the key of now')
    return 'refused 3 times, not stored'
  })),
  row('REL-043', 'Data integrity', 'P0', 'The key changes between the approval and the signature', 'A release is approved. The Admin makes a new key while the Owner has the old one on the screen. The Owner signs with the old one, then with the new one. A release that was signed before is checked again.', 'The old one is refused: key_changed. The new one signs, and what was signed before stays good.', async () => alone(async () => {
    const [{ id, release }, before] = [await approved(), await approved()]
    const old = (await studioKey()).key!
    must((await signingRelease(before.id, before.release.id)).status === 200, 'the first signature did not work')
    const made = await signingStep('POST', '/key', { heldBy: 'studio', name: 'The next one', instead: old.id }, second())
    must(made.status === 200, `the new key answered ${made.status} ${short(made.text)}`)
    conflict(await signingRelease(id, release.id, { keyId: old.id }), 'key_changed', 'the old key')
    same((await signingRelease(id, release.id)).body.state, 'published', 'the new key')
    same((await verified(await fileOf(before.id, before.release.id), old.publicKey)).ok, true, 'the release that was signed before')
    const late = await signingStep('POST', '/key', { heldBy: 'studio', name: 'Too late', instead: old.id }, second())
    conflict(late, 'key_changed', 'a new key in the place of one that is gone')
    return 'the old one refused, the new one signs'
  })),
  row('REL-044', 'Security', 'P0', 'A signed file that somebody changed', 'Change one byte in the middle, cut the last 100 bytes off, and add 100 at the end. Check each with the public key.', 'None of them is taken for the release.', async () => {
    const { id, release } = await out()
    const file = await fileOf(id, release.id), { key, older } = await signing()
    const publicKey = [key!, ...older].find(({ name }) => name === release.published!.key)!.publicKey
    const middle = file.slice()
    middle[Math.floor(file.length / 2)]! ^= 1
    const said: string[] = []
    for (const [what, bytes] of [['one byte', middle], ['cut', file.slice(0, -100)], ['longer', new Uint8Array([...file, ...new Uint8Array(100).fill(65)])]] as const) {
      const read = await verified(bytes, publicKey)
      must(!read.ok, `${what}: it is taken`)
      said.push(`${what}: ${read.reason}`)
    }
    return said.join(', ')
  }),
]

const forTests: Scenario[] = [
  row('REL-051', 'Security', 'P0', 'A release only for tests does not reach the real work', 'One person alone releases a package for tests, without a second person and without a report. The signed file is given to an area for the real work and to one for tests.', 'The area for the real work refuses it. The other one takes it.', async () => alone(async () => {
    const { id } = await project(small(), undefined, boss())
    const key = await keySigner(localKey())
    must(key.ok, 'the key of this machine cannot be read')
    await customerKey(key.signer.public_key ?? '', 'This machine')
    try {
      const release = await ask(id, { forTests: true }, boss())
      const { toSign } = (await step(boss(), 'GET', id, `/releases/${release.id}/statement`)).body as { toSign: string }
      const signed = await signingRelease(id, release.id, { signature: base64(await key.signer.sign(Buffer.from(toSign, 'base64'))) })
      must(signed.status === 200, `signing answered ${signed.status} ${short(signed.text)}`)
      const raw = await fileOf(id, release.id), by = await operator()
      const [real, trial] = [await by.ask(areaPath('work', '/releases'), { method: 'POST', raw }), await by.ask(areaPath('try-out', '/releases'), { method: 'POST', raw })]
      must(real.status >= 400 && real.status < 500, `the area for the real work answered ${real.status} ${short(real.text)}`)
      must(trial.status < 300, `the area for tests answered ${trial.status} ${short(trial.text)}`)
      return `work: ${real.status} ${real.body?.error?.details?.reason ?? codeOf(real as unknown as Answer)}. Tests: taken`
    } finally {
      await studioKey()
    }
  })),
  row('REL-052', 'Security', 'P1', 'An editor cannot release for tests, and errors still count', 'The editor asks for a release for tests. The Owner asks for one of a package with an error, and for one without a number.', 'All three are refused.', async () => {
    const good = await project(small(), undefined, writer())
    const said = [refusal(await asking(good.id, { forTests: true }), 403, 'the editor')]
    const broken = await project(small().map((file) => (file.path === FLOW ? { ...file, content: file.content.replace('agent: letter-reader', 'agent: nobody-here') } : file)), undefined, writer())
    const without = await project(small().map((file) => (file.path === HEAD ? { ...file, content: file.content.replace(/^version: .*$/m, 'version: draft') } : file)), undefined, writer())
    for (const [{ id }, code] of [[broken, 'check'], [without, 'number']] as const) {
      const answer = await asking(id, { forTests: true }, boss())
      conflict(answer, 'not_ready', code)
      must(needsOf(answer).includes(code), `${code} is not named: ${needsOf(answer).join()}`)
      said.push(code)
    }
    return said.join(', ')
  }),
  row('REL-053', 'Boundary', 'P2', 'The list of releases, page by page', 'Ask for and withdraw 7 releases. Read the list by two. Ask with a limit of 0, 51 and "all", and with a place that is none.', 'All 7 come, the newest first, each once. The wrong questions are refused with 400.', async () => {
    const id = await readyProject(), made: string[] = []
    for (let turn = 0; turn < 7; turn++) {
      const release = await ask(id)
      await step(writer(), 'POST', id, `/releases/${release.id}/withdraw`)
      made.unshift(release.id)
    }
    const seen: string[] = []
    for (let before: string | null = null, turn = 0; turn < 10; turn++) {
      const { body } = await step(viewer(), 'GET', id, `/releases?limit=2${before ? `&before=${before}` : ''}`)
      seen.push(...body.releases.map((one: StudioRelease) => one.id))
      before = body.next
      if (!before) break
    }
    same(seen, made, 'the releases')
    for (const query of ['limit=0', 'limit=51', 'limit=all', 'before=none', 'unknown=1']) refusal(await step(viewer(), 'GET', id, `/releases?${query}`), 400, query)
    return '7 on 4 pages'
  }),
]

export default [...way, ...changes, ...decisions, ...reports, ...keys, ...forTests]
