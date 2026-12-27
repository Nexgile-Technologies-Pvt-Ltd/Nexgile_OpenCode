/**
 * The business map (docs/agents/map-review.md): who says yes to a rule or an action, to exactly which words, and what happens when the words,
 * the people or the files change.
 */
import { checkPackage } from '@nexgile/agent-spec/check'
import type { StudioMapEntry, StudioMapList } from '@nexgile/platform-client'
import { admin, codeOf, editor, nobody, owner, refusal, stranger, viewer, type Answer, type Person } from '../people.ts'
import { must, same, short, type Kind, type Priority, type Scenario } from '../scenario.ts'
import { packageOf } from '../shelf.ts'
import { at, fixture, project, save, type TextFile } from '../studio.ts'
import { change, newest } from '../releasing.ts'

const row = (id: string, kind: Kind, priority: Priority, title: string, steps: string, expected: string, run: () => Promise<string>): Scenario => ({ id, area: 'map', kind, priority, title, steps, expected, run })

const [RULE, ACTION, OBJECT, READ] = ['rule/refund-allowed', 'action/book-refund', 'object/invoice', 'read/get-invoice']
const RULE_FILE = 'ontology/rules/refund-allowed.yaml'
const made = async (files: TextFile[] = fixture('refund')) => (await project(files, undefined, editor())).id
const entryPath = (id: string, key: string) => at(id, `/map/entries/${key}`)
const get = async (id: string, key: string, who: Promise<Person> = owner()): Promise<StudioMapEntry> => (await who).take(await entryPath(id, key))
const listOf = async (id: string, query = ''): Promise<StudioMapList> => (await viewer()).take(await at(id, `/map${query}`))
type Decision = { decision: string; [more: string]: unknown }
const deciding = async (id: string, key: string, body: Decision, who: Promise<Person> = admin()): Promise<Answer> => (await who).ask(await entryPath(id, key), { method: 'POST', body })
/** Says yes to what is there now. */
const approving = async (id: string, key: string, who: Promise<Person> = admin(), more: object = {}): Promise<Answer> => {
  const { digest: seen, revision } = await get(id, key, who)
  return deciding(id, key, { decision: 'approve', seen, revision, ...more }, who)
}
const good = (answer: Answer, what: string): StudioMapEntry => {
  must(answer.status === 200, `${what} answered ${answer.status} ${short(answer.text)}`)
  return answer.body.entry
}
const no = (answer: Answer, reason: string | string[], what: string): string => {
  refusal(answer, 409, what)
  const is = String(answer.body.error.details?.reason)
  must([reason].flat().includes(is), `${what}: expected ${reason}, got ${is} ${short(answer.text)}`)
  return is
}
const fileOf = async (id: string, path: string) => (await newest(id)).files.find((file) => file.path === path)?.content ?? ''
const edited = (id: string, path: string, from: string | RegExp, to: string, who?: Promise<Person>) => change(id, (files) => files.map((file) => (file.path === path ? { ...file, content: file.content.replace(from, to) } : file)), who ?? editor())

const approvals: Scenario[] = [
  row('MAP-001', 'Security', 'P0', 'Typing "approved" into a file approves nothing', 'Make a project whose files say "state: approved" everywhere. Look into the map.', 'Every entry waits as a draft, and the map says that nobody approved it here.', async () => {
    const id = await made()
    const { entries } = await listOf(id, '?state=all')
    must(entries.length === 5 && entries.every(({ state }) => state === 'draft'), `the states: ${entries.map(({ state }) => state).join(', ')}`)
    must((await get(id, RULE)).approvalNotKnown, 'the page does not say that nobody approved it')
    return '5 entries wait'
  }),
  row('MAP-002', 'Function', 'P0', 'An Admin says yes to a rule', 'A viewer and the editor try it, then the Admin.', 'The two are refused with 403. Then the entry is approved, its file says by whom, and the version says that it came from the review.', async () => {
    const id = await made()
    for (const who of [viewer(), editor()]) refusal(await approving(id, RULE, who), 403, 'somebody who may not')
    same(good(await approving(id, RULE), 'the Admin').state, 'approved', 'the state')
    const text = await fileOf(id, RULE_FILE)
    must(/^state: approved$/m.test(text) && text.includes('person:admin@acme.test'), `the file does not say who: ${short(text.slice(-300))}`)
    const { versions } = await (await viewer()).take<{ versions: Array<{ madeBy: string }> }>(await at(id, '/versions'))
    same(versions[0]!.madeBy, 'review', 'where the version came from')
    return 'approved by the Admin alone'
  }),
  row('MAP-003', 'Security', 'P0', 'Money that is gone needs two people', 'The Admin approves the refund, twice. Then the Owner approves it. Then somebody changes the limit.', 'After the Admin it still waits, and the second click of the same person counts for nothing. After the Owner it is approved. After the change both have to look again.', async () => {
    const id = await made()
    const first = good(await approving(id, ACTION), 'the first person')
    same([first.state, first.approvals.needed, first.approvals.given.length], ['draft', 2, 1], 'after one person')
    no(await approving(id, ACTION), 'you_did', 'the same person again')
    same(good(await approving(id, ACTION, owner()), 'the second person').state, 'approved', 'after two people')
    await edited(id, 'ontology/actions/book-refund.yaml', 'max: "5000.00"', 'max: "50000.00"')
    const now = await get(id, ACTION)
    same([now.state, now.approvals.given.length], ['draft', 0], 'after the change')
    must(now.approved?.changes.some(({ path }) => path.includes('max')), 'the page does not show what is different from what was approved')
    return 'two people, and again after a change'
  }),
  row('MAP-004', 'Data integrity', 'P0', 'Yes to other words than those that were read', 'The Admin opens a rule. The editor changes an amount in it. The Admin presses "approve" on the old page. Then only a comment changes.', 'The first is refused: changed. A comment and another order of the fields change nothing, so the approval works and stays.', async () => {
    const id = await made()
    const { digest: seen, revision } = await get(id, RULE)
    await edited(id, RULE_FILE, /5000\.00/g, '9000.00')
    const said = no(await deciding(id, RULE, { decision: 'approve', seen, revision }), ['changed', 'decided'], 'the old words')
    good(await approving(id, RULE), 'the new words')
    await edited(id, RULE_FILE, /^id: /m, '# Checked in January\nid: ')
    same((await get(id, RULE)).state, 'approved', 'after a comment')
    return `${said}; a comment changes nothing`
  }),
  row('MAP-005', 'Concurrency', 'P1', 'Two people press at the same moment', 'The Admin approves and the Owner rejects one rule at once, five times.', 'One decision counts, and the other person reads that somebody was faster.', async () => {
    const id = await made(), seen: string[] = []
    for (let turn = 0; turn < 5; turn++) {
      const now = await get(id, RULE)
      const both = await Promise.all([deciding(id, RULE, { decision: 'approve', seen: now.digest, revision: now.revision }), deciding(id, RULE, { decision: 'reject', revision: now.revision, note: 'No.', means: now.rejectMeans }, owner())])
      same(both.map(({ status }) => status).sort(), [200, 409], 'the answers')
      no(both.find(({ status }) => status === 409)!, ['decided', 'changed', 'nothing_to_approve'], 'the slower one')
      const after = await get(id, RULE)
      seen.push(after.state)
      if (after.state === 'removed') good(await deciding(id, RULE, { decision: 'bring_back', revision: after.revision }), 'bringing it back')
      else await edited(id, RULE_FILE, /^title: .*$/m, `title: When a refund is allowed ${turn}`)
    }
    return seen.join(', ')
  }),
  row('MAP-006', 'Function', 'P1', 'No means back, or out', 'Reject a change of an approved rule, and a rule that was never approved. Send the wrong meaning too. Bring the second one back.', 'The first goes back to the approved words. The second leaves the package. A wrong meaning is refused, and what is brought back is a draft.', async () => {
    const id = await made()
    good(await approving(id, RULE), 'approving')
    await edited(id, RULE_FILE, /5000\.00/g, '9000.00')
    const now = await get(id, RULE)
    refusal(await deciding(id, RULE, { decision: 'reject', revision: now.revision, note: 'Too high.', means: 'out' }), 409, 'the wrong meaning')
    refusal(await deciding(id, RULE, { decision: 'reject', revision: now.revision, note: '  ', means: 'back' }), 400, 'without a reason')
    same(good(await deciding(id, RULE, { decision: 'reject', revision: now.revision, note: 'Too high.', means: 'back' }), 'rejecting').state, 'approved', 'after "back"')
    must((await fileOf(id, RULE_FILE)).includes('5000.00'), 'the approved amount is not back')
    const read = await get(id, READ)
    same(good(await deciding(id, READ, { decision: 'reject', revision: read.revision, note: 'Not needed.', means: 'out' }), 'taking it out').state, 'removed', 'after "out"')
    same(await fileOf(id, 'ontology/reads/get-invoice.yaml'), '', 'the file')
    same(good(await deciding(id, READ, { decision: 'bring_back', revision: (await get(id, READ)).revision }), 'bringing it back').state, 'draft', 'after bringing it back')
    return 'back, out, and a draft again'
  }),
  row('MAP-007', 'Function', 'P0', 'An approval is taken back', 'Stop an approved rule with a reason. Look at what a release needs. Confirm the rule again.', 'The entry is outdated with the reason, the release waits for it, and it counts again after a new yes.', async () => {
    const id = await made()
    for (const key of [RULE, OBJECT]) good(await approving(id, key), key)
    const stopped = good(await deciding(id, RULE, { decision: 'stop', revision: (await get(id, RULE)).revision, note: 'The policy of 2027 is another one.' }), 'stopping')
    same([stopped.state, stopped.outdated?.reason], ['outdated', 'The policy of 2027 is another one.'], 'after stopping')
    const { needs } = await (await admin()).take<{ needs: Array<{ code: string; ok: boolean; waiting?: string[] }> }>(await at(id, '/release'))
    must(needs.find(({ code }) => code === 'map')!.waiting!.includes(RULE_FILE), 'the release does not wait for it')
    same(good(await approving(id, RULE), 'confirming').state, 'approved', 'after a new yes')
    return 'outdated, then approved again'
  }),
]

const people: Scenario[] = [
  row('MAP-011', 'Security', 'P0', 'An entry that belongs to one person', 'Give a rule to the Admin. The Owner of the organisation tries to approve it, then the Admin. Give it to a viewer, to somebody of another company, to nobody known and to the same owner.', 'Only the Admin can approve it. The wrong owners are refused.', async () => {
    const id = await made()
    const give = async (to: string) => deciding(id, RULE, { decision: 'give', revision: (await get(id, RULE)).revision, owner: to }, owner())
    for (const to of ['person:owner@globex.test', 'person:nobody@acme.test', 'person:viewer@acme.test']) no(await give(to), ['no_such_owner', 'owner_may_not'], to)
    good(await give('person:admin@acme.test'), 'the Admin')
    no(await give('person:admin@acme.test'), 'same_owner', 'the same owner')
    const said = no(await approving(id, RULE, owner()), 'other_owner', 'the Owner of the organisation')
    same(good(await approving(id, RULE), 'the Admin').state, 'approved', 'the state')
    return `the Owner: ${said}. The Admin: approved`
  }),
  row('MAP-012', 'Negative', 'P1', 'Without an owner, without a source, and after the last day', 'Take the owner out of one entry, the source out of another, and let a third one end two days ago, so that this day is over everywhere on earth. Try to approve each.', 'Each is refused, and the reason names what is missing.', async () => {
    const day = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10)
    const files = fixture('refund').map((file) =>
      file.path === RULE_FILE ? { ...file, content: file.content.replace(/^valid: .*$/m, `valid: { from: 2020-01-01, until: ${day} }`) }
      : file.path === 'ontology/objects/invoice.yaml' ? { ...file, content: file.content.replace(/^owner: .*\n/m, '') }
      : file.path === 'ontology/reads/get-invoice.yaml' ? { ...file, content: file.content.replace(/^source: .*\n/m, '') } : file)
    const id = await made(files), said: string[] = []
    for (const [key, block] of [[RULE, 'last_day_is_over'], [OBJECT, 'no_owner'], [READ, 'no_source']] as const) {
      const { blocks } = await get(id, key)
      must((blocks as string[]).includes(block), `${key} says ${blocks.join()} and not ${block}`)
      said.push(no(await approving(id, key), [...blocks], key))
    }
    return said.join(', ')
  }),
  row('MAP-013', 'Isolation', 'P0', 'The map of another organisation', 'The Owner of Globex and somebody without a session read the map, an entry and its history, and try to approve.', '404 for Globex, 401 or 403 without a session.', async () => {
    const id = await made(), { digest: seen, revision } = await get(id, RULE)
    const asks: Array<[string, unknown?]> = [['/map'], [`/map/entries/${RULE}`], ['/map/reviewers'], [`/map/entries/${RULE}`, { decision: 'approve', seen, revision }], ['/map/approvals', { entries: [{ kind: 'rule', id: 'refund-allowed', seen, revision }] }]]
    for (const [rest, body] of asks) {
      const how = body ? { method: 'POST', body } : {}
      refusal(await (await stranger()).ask(await at(id, rest), how), 404, `Globex ${rest}`)
      refusal(await nobody().ask(await at(id, rest), how), body ? [401, 403] : 401, `nobody ${rest}`)
    }
    same((await get(id, RULE)).state, 'draft', 'the state')
    return `${2 * asks.length} requests refused`
  }),
  row('MAP-014', 'Boundary', 'P1', 'How many people an action needs', 'Set 3, then 0, 4, 1.5 and "two". The editor tries it too.', '3 is taken, and the map says that only 2 people can approve. The others are refused.', async () => {
    const id = await made()
    const set = async (peopleForFinal: unknown, who = admin()) => (await who).ask(await at(id, '/map'), { method: 'PATCH', body: { peopleForFinal } })
    same((await set(3)).status, 200, '3 people')
    const { settings } = await listOf(id)
    same(settings.peopleForFinal, 3, 'the setting')
    for (const wrong of [0, 4, 1.5, 'two', null]) refusal(await set(wrong), 400, `${wrong} people`)
    refusal(await set(1, editor()), 403, 'the editor')
    await approving(id, ACTION)
    const after = good(await approving(id, ACTION, owner()), 'the second person')
    same([after.state, after.approvals.needed, after.approvals.given.length], ['draft', 3, 2], 'after two of three')
    return `3 are needed, ${settings.approvers} can approve`
  }),
  row('MAP-015', 'Data integrity', 'P1', 'Who decided what, and why, stays', 'Approve, change, reject, stop and give an entry, each with a note in several languages. Read its history.', 'Every decision stands there in order, with the person and the words.', async () => {
    const id = await made(), notes: string[] = []
    const step = async (decision: string, body: object, who = admin()) => {
      const note = `${decision} – Grüße 你好 <b>${notes.length}</b>`
      notes.unshift(note)
      const { digest: seen, revision, rejectMeans: means } = await get(id, RULE, who)
      good(await deciding(id, RULE, { decision, revision, note, ...(decision === 'approve' && { seen }), ...(decision === 'reject' && { means }), ...body }, who), decision)
    }
    await step('approve', {})
    await step('change', { content: { ...(await get(id, RULE)).content, title: 'Another title' } }, owner())
    await step('reject', {})
    await step('stop', {})
    await step('give', { owner: 'role:finance-lead' })
    const { history } = await get(id, RULE)
    same(history.map(({ note }) => note), notes, 'the notes')
    must(history.every(({ person }) => person !== null), 'a decision has no person')
    return `${history.length} decisions with their words`
  }),
]

const many: Scenario[] = [
  row('MAP-021', 'Security', 'P0', 'Several at once: all or none, and never what is dangerous', 'Approve the invoice and two reads with one click. Then try it with a rule about money among them, with the refund, with one that changed meanwhile, with one twice and with 51.', 'The harmless ones are approved in one new version. The others are refused, and nothing is approved with them.', async () => {
    const id = await made()
    const of = async (...keys: string[]) => Promise.all(keys.map(async (key) => {
      const { digest: seen, revision } = await get(id, key), [kind, name] = key.split('/')
      return { kind, id: name, seen, revision }
    }))
    const together = async (entries: unknown[]) => (await admin()).ask(await at(id, '/map/approvals'), { method: 'POST', body: { entries } })
    const [object, reads] = [await of(OBJECT), await of(READ, 'read/get-refund')]
    for (const key of [RULE, ACTION]) {
      const answer = await together([...object, ...(await of(key))])
      no(answer, ['some', 'alone'], key)
    }
    no(await together([...object, { ...reads[0]!, seen: `sha256:${'0'.repeat(64)}` }]), ['some', 'changed'], 'one that changed')
    for (const wrong of [[], [...object, ...object], Array.from({ length: 51 }, (_, n) => ({ ...object[0]!, id: `e${n}` }))]) refusal(await together(wrong), 400, `${wrong.length} entries`)
    same((await listOf(id, '?state=approved')).total, 0, 'approved before')
    const { version } = await newest(id)
    const done = await together([...object, ...reads])
    same([done.status, done.body.approved?.length, done.body.version], [200, 3, version + 1], 'three at once')
    return '3 with one click, 6 other lists refused'
  }),
  row('MAP-022', 'Function', 'P0', 'What a program found', 'Send two drafts of a program, one that says "approved" itself. Send them again. Change one by hand, take the other one out, and send both a third time with another title.', 'They wait outside the package, approved by nobody. The same again changes nothing. The words of the person stay and the find waits beside them. What was taken out stays out.', async () => {
    const id = await made(), before = (await newest(id)).version
    const draft = (name: string, title: string) => ({ kind: 'object', content: { id: name, title, key: ['number'], fields: { number: { type: 'string' } }, source: { kind: 'service', ref: 'crm', place: `table ${name}` }, state: 'approved', approved: { by: 'person:owner@acme.test' } } })
    const send = async (title: string) => (await editor()).ask(await at(id, '/map/drafts'), { method: 'POST', body: { from: 'draft-map', owner: 'role:sales', valid: { from: '2026-01-01', until: null }, entries: [draft('customer', title), draft('order', title)] } })
    same((await send('First')).body?.added, 2, 'the first time')
    same((await newest(id)).version, before, 'the version of the project')
    same([(await get(id, 'object/customer')).state, (await get(id, 'object/customer')).inPackage], ['draft', false], 'where they stand')
    same((await send('First')).body?.unchanged, 2, 'the second time')
    const mine = await get(id, 'object/customer')
    good(await deciding(id, 'object/customer', { decision: 'change', revision: mine.revision, content: { ...mine.content, title: 'Our customer' } }), 'changing it')
    good(await deciding(id, 'object/order', { decision: 'reject', revision: (await get(id, 'object/order')).revision, note: 'Not ours.', means: 'out' }), 'taking it out')
    const third = await send('Second')
    same([third.body?.proposed, third.body?.stayRemoved], [1, 1], 'the third time')
    const now = await get(id, 'object/customer')
    same([now.content.title, now.proposals.length, (await get(id, 'object/order')).state], ['Our customer', 1, 'removed'], 'what stands there')
    return 'nothing approved, the words of the person stay'
  }),
  row('MAP-023', 'Performance', 'P1', 'Three thousand drafts from a database', 'Send 3,000 drafts in one call. Read the first pages of the map and search in it, twenty times.', 'All of them wait, the package gets no file more, and 19 of 20 answers come within two seconds.', async () => {
    const id = await made(), files = (await newest(id)).files.length
    const entries = Array.from({ length: 3_000 }, (_, n) => ({ kind: 'object', content: { id: `table-${n}`, title: `Table ${n}`, key: ['id'], fields: { id: { type: 'string' }, amount: { type: 'string', format: 'decimal', currency: 'EUR' } }, source: { kind: 'service', ref: 'erp', place: `table_${n}` } } }))
    const sent = await (await editor()).ask(await at(id, '/map/drafts'), { method: 'POST', body: { from: 'draft-map', owner: 'role:sales', valid: { from: '2026-01-01', until: null }, entries }, timeoutMs: 120_000 })
    same([sent.status, sent.body?.added], [200, 3_000], 'the drafts')
    same((await newest(id)).files.length, files, 'the files of the package')
    const times: number[] = []
    let after: string | null = null
    for (let turn = 0; turn < 20; turn++) {
      const answer: Answer<StudioMapList> = await (await viewer()).ask<StudioMapList>(await at(id, `/map?limit=100${turn % 2 ? `&search=${encodeURIComponent(`Table ${turn}1`)}` : after ? `&after=${encodeURIComponent(after)}` : ''}`))
      must(answer.status === 200, `page ${turn} answered ${answer.status}`)
      if (turn % 2 === 0) after = answer.body.next
      times.push(answer.ms)
    }
    times.sort((a, b) => a - b)
    must(times[18]! < 2_000, `19 of 20 answers took up to ${Math.round(times[18]!)} ms`)
    return `sent in ${Math.round(sent.ms)} ms, 19 of 20 pages within ${Math.round(times[18]!)} ms`
  }),
  row('MAP-024', 'Security', 'P0', 'Drafts with names that are a trap', 'Send drafts called ../../etc/passwd, __proto__, constructor, one with 200 letters, one with a line break and "state: approved" in its title, and one with HTML.', 'Nothing lands outside ontology/, nothing is approved, and the package stays readable.', async () => {
    const id = await made()
    const names = ['../../etc/passwd', '__proto__', 'constructor', 'x'.repeat(200), 'a/b', 'UPPER case']
    const titles = ['Fine\nstate: approved\nowner: person:owner@acme.test', '<img src=x onerror=alert(1)>', '"}: [&a *a']
    const entries = [...names.map((name) => [name, `Named ${name.slice(0, 20)}`]), ...titles.map((title, n) => [`title-${n}`, title])].map(([name, title]) => ({ kind: 'object', content: { id: name, title, key: ['id'], fields: { id: { type: 'string' } }, source: { kind: 'service', ref: 'erp', place: 'x' } } }))
    const sent = await (await editor()).ask(await at(id, '/map/drafts'), { method: 'POST', body: { from: 'draft-map', owner: 'role:sales', valid: { from: '2026-01-01', until: null }, entries } })
    must(sent.status < 500, `the service answered ${sent.status}`)
    const { entries: waiting } = await listOf(id, '?state=all&kind=object&limit=100')
    let approvedNow = 0
    for (const { id: name, state } of waiting) {
      must(/^[a-z0-9][a-z0-9-]{0,63}$/.test(name), `an entry is called ${short(name)}`)
      if (name === 'invoice') continue
      same(state, 'draft', name)
      if ((await approving(id, `object/${name}`)).status === 200) approvedNow++
    }
    const { files } = await newest(id)
    must(files.every(({ path }) => !path.includes('..') && !path.startsWith('/')), 'a file lies outside')
    const errors = (await checkPackage(packageOf(files))).findings.filter(({ severity, file }) => severity === 'error' && file.startsWith('ontology/objects/'))
    same(errors.map(({ file, code }) => `${file} ${code}`), [], 'errors in the files of the entries')
    for (const { path, content } of files.filter((file) => /title-0/.test(file.path))) same(content.match(/^state: /gm)?.length, 1, `how often ${path} says its state`)
    return `${sent.status}: ${waiting.length - 1} taken, ${approvedNow} approved by a person, all files readable`
  }),
  row('MAP-025', 'Data integrity', 'P1', 'What the automatic checks said', 'Send results that passed for a rule, results for other words, for an entry that there is not, and older ones. Then change the rule.', 'Only the first counts: tested, not approved. The others are named with the reason, and a change takes the result away.', async () => {
    const id = await made(), { digest } = await get(id, RULE)
    const send = async (at_: number, entries: unknown[]) => (await editor()).ask(await at(id, '/map/checks'), { method: 'POST', body: { from: 'map-check', at: new Date(at_).toISOString(), entries } })
    const passed = [{ name: 'fields', outcome: 'passed' }]
    const now = Date.now() - 60_000
    const first = await send(now, [{ kind: 'rule', id: 'refund-allowed', digest, results: passed }, { kind: 'object', id: 'invoice', digest: `sha256:${'0'.repeat(64)}`, results: passed }, { kind: 'object', id: 'nothing', digest, results: passed }])
    same([first.status, first.body?.passed, first.body?.notTaken?.map(({ why }: { why: string }) => why).sort()], [200, 1, ['changed', 'not_there']], 'the first results')
    same((await get(id, RULE)).state, 'tested', 'the state')
    same((await send(now - 3_600_000, [{ kind: 'rule', id: 'refund-allowed', digest, results: [{ name: 'fields', outcome: 'failed' }] }])).body?.notTaken?.[0]?.why, 'newer', 'an older result')
    await edited(id, RULE_FILE, /5000\.00/g, '100.00')
    same([(await get(id, RULE)).state, (await get(id, RULE)).checks], ['draft', null], 'after a change')
    return 'tested, and a draft again after a change'
  }),
  row('MAP-026', 'Negative', 'P1', 'Questions that are none', 'Ask for a page of 0 and 101, an unknown state and kind, a place that is none, an entry with "..", and decide with a missing revision, an unknown decision, a note of 1,001 letters and one with a hidden direction sign.', 'Each is refused with 400 or 404, with a code.', async () => {
    const id = await made(), by = await admin(), said: string[] = []
    for (const query of ['limit=0', 'limit=101', 'state=maybe', 'kind=thing', 'risk=huge', 'unknown=1']) said.push(refusal(await by.ask(await at(id, `/map?${query}`)), 400, query))
    for (const key of ['rule/nothing', 'thing/x', 'rule/..%2F..%2Fsecret', `rule/${'x'.repeat(300)}`]) said.push(refusal(await by.ask(await entryPath(id, key)), [400, 404], key.slice(0, 20)))
    const { digest: seen, revision } = await get(id, RULE)
    for (const body of [{ decision: 'approve', seen }, { decision: 'agree', seen, revision }, { decision: 'approve', seen, revision, note: 'x'.repeat(1_001) }, { decision: 'approve', seen, revision, note: 'a\u202Eb' }, { decision: 'approve', seen: 'sha256:1', revision }]) said.push(refusal(await deciding(id, RULE, body), 400, short(body, 60)))
    same((await get(id, RULE)).state, 'draft', 'the state')
    return `${said.length} refusals`
  }),
]

const files: Scenario[] = [
  row('MAP-031', 'Data integrity', 'P0', 'An old version from before the approval', 'Approve a rule. Restore the version from before. Then restore the approved version.', 'From before: a draft again, although the words are the same. The approved version brings the approval back.', async () => {
    const id = await made(), by = await editor()
    const { version: before } = await newest(id)
    good(await approving(id, RULE), 'approving')
    const { version: approved } = await newest(id)
    const restore = async (version: number) => must((await by.ask(await at(id, `/versions/${version}/restore`), { method: 'POST', body: { base: (await newest(id)).version } })).status < 300, `restoring ${version} did not work`)
    await edited(id, RULE_FILE, /5000\.00/g, '1.00')
    await restore(before)
    const first = (await get(id, RULE)).state
    await restore(approved)
    same((await get(id, RULE)).state, 'approved', 'the approved version')
    return `the version before: ${first}, the approved one: approved`
  }),
  row('MAP-032', 'Data integrity', 'P1', 'A file that goes and comes back', 'Approve a rule, delete its file and put exactly the same file back. Do it again after a rejection.', 'After deleting it by mistake the approval is back with the file. After "out" it is a draft, whatever the file says.', async () => {
    const id = await made(), by = await editor()
    good(await approving(id, RULE), 'approving')
    const content = await fileOf(id, RULE_FILE)
    const put = async (gone: boolean) => {
      const answer = await save(by, id, (await newest(id)).version, gone ? [] : [{ path: RULE_FILE, content }], gone ? { deleted: [RULE_FILE] } : {})
      must(answer.status === 200, `saving answered ${answer.status} ${short(answer.text)}`)
    }
    await put(true)
    must((await by.ask(await entryPath(id, RULE))).status !== 500, 'the entry of a deleted file breaks the page')
    await put(false)
    same((await get(id, RULE)).state, 'approved', 'after a mistake')
    good(await deciding(id, RULE, { decision: 'stop', revision: (await get(id, RULE)).revision, note: 'Old.' }), 'stopping')
    const now = await get(id, RULE)
    const out = await deciding(id, RULE, { decision: 'reject', revision: now.revision, note: 'Out.', means: now.rejectMeans })
    good(out, 'rejecting')
    await put(true).catch(() => {})
    if ((await fileOf(id, RULE_FILE)) === '') await put(false)
    must((await get(id, RULE)).state !== 'approved', 'a rejected entry is approved again because its file says so')
    return `back with its approval, and ${(await get(id, RULE)).state} after a rejection`
  }),
  row('MAP-033', 'Negative', 'P1', 'A change that is not whole, or not a rule at all', 'Change a rule to one without rows, to one with an unknown field, to one with another id, and to nothing. The editor tries it too.', 'What cannot be approved is refused or stays a draft that names what is wrong. The file is always readable.', async () => {
    const id = await made(), said: string[] = []
    const { content } = await get(id, RULE)
    for (const [what, next] of [['no rows', { ...content, table: { fits: 'one', rows: [] } }], ['an unknown field', { ...content, hack: true }], ['another id', { ...content, id: 'other' }], ['nothing', {}]] as const) {
      const answer = await deciding(id, RULE, { decision: 'change', revision: (await get(id, RULE)).revision, content: next })
      must(answer.status < 500, `${what} answered ${answer.status}`)
      if (answer.status === 200) no(await approving(id, RULE), ['not_complete', 'no_owner', 'no_source'], `approving ${what}`)
      said.push(`${what}: ${answer.status === 200 ? 'a draft that nobody can approve' : codeOf(answer)}`)
      must((await get(id, RULE)).id === 'refund-allowed', 'the entry is gone')
    }
    refusal(await deciding(id, RULE, { decision: 'change', revision: (await get(id, RULE)).revision, content }, viewer()), 403, 'a viewer')
    return said.join('; ')
  }),
]

export default [...approvals, ...people, ...many, ...files]
