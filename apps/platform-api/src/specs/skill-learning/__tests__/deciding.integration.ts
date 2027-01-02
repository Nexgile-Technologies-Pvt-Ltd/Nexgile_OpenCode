/**
 * LRN-5 on PostgreSQL: a person accepts a proposal of **Improve our skills**, takes it back, recommends it or sends it on. The skill's text changes
 * through the co-editing service, as in the product; the proposals are made by runs that the test plays (learning-world.ts).
 *
 * Run by `bun run test:platform specs/skill-learning/__tests__/deciding` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { DocumentVersionPage, SKILL_LEARNING_LIMITS, type ChangedLine } from '@nexgile/platform-client'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { VERSION_RATES } from '../../versions/store.ts'
import { PROPOSAL_VERSION_NAME } from '../deciding.ts'
import { decidingWorld, type DecidingWorld } from './deciding-world.ts'
import { FOLLOW_UP, LINE, type Project } from './learning-world.ts'

setDefaultTimeout(60_000)

const REASON = 'Our checklist says it already.'
let x: DecidingWorld

beforeAll(async () => {
  x = await decidingWorld('decide')
}, 120_000)
afterAll(async () => x?.close([FOLLOW_UP, REASON, LINE, 'what happens when a step fails']), 60_000)
// a fresh minute of rate limits for each test
beforeEach(() => void (x.w.clock.now += 61_000))

const DAY = 86_400_000
const says = (r: Answer): [number, string | null, string | null] => [r.status, r.body?.error?.code ?? null, r.body?.error?.details?.reason ?? null]
const lineAdded = (p: Project) => x.addsALine(p)
const lines = (before: string, after: string): ChangedLine[] => {
  const [a, b] = [before.split('\n'), after.split('\n')]
  // the longest common part, worked out here once more and slowly: the reader has to see what really changed
  const n = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) n[i]![j] = a[i] === b[j] ? n[i + 1]![j + 1]! + 1 : Math.max(n[i + 1]![j]!, n[i]![j + 1]!)
  const out: ChangedLine[] = []
  for (let i = 0, j = 0; i < a.length || j < b.length; ) {
    if (i < a.length && j < b.length && a[i] === b[j]) i++, j++
    else if (j >= b.length || (i < a.length && n[i + 1]![j]! >= n[i]![j + 1]!)) out.push({ mark: 'taken_out', text: a[i++]! })
    else out.push({ mark: 'added', text: b[j++]! })
  }
  return out.filter((l) => l.text.trim() !== '')
}
const sorted = (l: readonly ChangedLine[]) => l.map((c) => `${c.mark}: ${c.text}`).toSorted()
/** A skill of the project, written by its Editor. */
async function aSkill(p: Project, name: string, text: string): Promise<string> {
  const r = await x.w.call(x.P.owner, 'POST', `${x.org}/spec-projects/${p.id}/documents`, { kind: 'skill', name, title: name.replace(/-/g, ' '), markdown: `---\nname: ${name}\ndescription: How we do it.\ncategory: requirements\n---\n\n${text}` })
  if (r.status !== 201) throw new Error(`the skill answered ${r.status} ${r.text}`)
  return r.body.id
}
const automationOf = async (id: string) => ((await x.w.t.admin`select name, enabled, run_as_user_id as "runAs", created_by as "by" from automations where id = ${id}`) as Array<{ name: string; enabled: boolean; runAs: string; by: string }>)[0]
const DAILY = { name: 'Morning summary', instructions: 'Say what changed since yesterday.', cron: '0 9 * * 1-5', timezone: 'Europe/Berlin' }
/** Five chats of Mia alone, and the automation that is proposed for her. */
async function forMia() {
  const p = await x.project()
  const ask = 'Which work items changed since yesterday?'
  for (let i = 0; i < 5; i++) await x.place.shared(p, { by: x.P.mia, days: 1 + i, said: [`${ask} (${i})`] })
  const automationId = await x.improve(p)
  const saw = 'One person asks each morning what changed since the day before.'
  const at = await x.proposing(await x.start(automationId), ask, { saw })
  const r = await x.propose(at.turn, { kind: 'new_automation', saw, places: at.places, newAutomation: DAILY })
  await x.runs.end(at.second)
  return { p, id: r.structuredContent.proposal as string }
}

describe('a change of a skill', () => {
  test('accepting changes exactly the shown lines, as a version of the skill that names the proposal; going back restores the text byte for byte', async () => {
    const { p, ids } = await x.withProposals(lineAdded)
    const id = ids[0]!
    const before = await x.skillOf(p)
    const shown = await x.proposal(p, id)
    expect(shown).toMatchObject({ state: 'waits', canAccept: true, hinder: null, revision: before.revision, skillName: 'review-requirements', lines: [{ mark: 'added', text: LINE }], linesLeft: 0, goBackUntil: null, helped: null })

    const r = await x.accept(p, id)
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ state: 'accepted', canAccept: false, canDecide: false, decidedBy: { id: x.P.editor.userId }, goBackUntil: new Date(x.w.clock.now + SKILL_LEARNING_LIMITS.goBackDays * DAY).toISOString() })
    const after = await x.skillOf(p)
    expect(after.markdown).toBe(shown.change.kind === 'change_skill' ? shown.change.after! : '')
    expect(sorted(lines(before.markdown, after.markdown))).toEqual(sorted(shown.lines))
    expect(after.revision).toBeGreaterThan(before.revision)

    // its history: the text before, and the version that came from the proposal, with its link
    const listed = DocumentVersionPage.parse((await x.w.call(x.P.editor, 'GET', `${x.org}/documents/${before.id}/versions`)).body)
    const named = listed.items.find((v) => v.name === PROPOSAL_VERSION_NAME)
    expect(named).toMatchObject({ skillProposalId: id, createdBy: x.P.editor.userId })
    // the restore that put it into the skill leads to the proposal too; the text before does not
    expect(listed.items.filter((v) => v.skillProposalId === id).map((v) => v.id).toSorted()).toEqual(listed.items.filter((v) => v.id === named!.id || v.restoredFromVersionId === named!.id).map((v) => v.id).toSorted())
    expect((await x.versionsOf(before.id)).map((v) => v.markdown)).toContain(before.markdown)

    const back = await x.goBack(p, id, x.P.admin)
    expect([back.status, back.body.state, back.body.goBackUntil, back.body.decidedBy.id]).toEqual([200, 'taken_back', null, x.P.admin.userId])
    const now = await x.skillOf(p)
    expect([now.markdown, now.title]).toEqual([before.markdown, before.title])
    expect(Buffer.from(now.markdown).equals(Buffer.from(before.markdown))).toBe(true)
    expect(await x.auditOf(id)).toEqual(['made', 'accepted', 'taken_back'])
    // what a decided proposal shows are its own lines still
    expect((await x.proposal(p, id)).lines).toEqual([{ mark: 'added', text: LINE }])
  })

  test('twelve changes of twelve kinds: what is shown is what happens', async () => {
    const text = [
      '# How we review', '', 'Read it whole first.', '', '1. Ask who decides.', '2. Ask for the amount.', '3. Ask for the day.', '', '- Größe: *im Lager*', '- Preis 💶 in Cent', '', '| Field | Meaning |', '| --- | --- |', '| amount | whole cents |', '| day | calendar day |', '',
      '```', 'if (a < b) return', '```', '', '## At the end', '', 'Say what is open. Say it twice.', '',
    ].join('\n')
    const long = `The longest line of all: ${'word '.repeat(300).trim()}.`
    const edits: Record<string, Array<{ find: string; put: string }>> = {
      'one-line-more': [{ find: 'Ask for the day.', put: 'Ask for the day.\n4. Ask who is told.' }],
      'at-the-end': [{ find: '', put: 'And say who owns it.' }],
      'another-word': [{ find: 'Read it whole first.', put: 'Read it whole, then again.' }],
      'a-line-less': [{ find: '\n2. Ask for the amount.', put: '' }],
      'two-at-once': [{ find: 'Ask who decides.', put: 'Ask who decides, by name.' }, { find: 'Say it twice.', put: 'Say it once.' }],
      'umlaut-and-sign': [{ find: 'Preis 💶 in Cent', put: 'Preis 💶 in ganzen Cent, nie in Euro (größer als 0)' }],
      'a-table-row': [{ find: '| day | calendar day |', put: '| day | calendar day |\n| owner | the person who decides |' }],
      'in-the-code': [{ find: 'if (a < b) return', put: 'if (a <= b) return' }],
      'a-new-part': [{ find: '## At the end', put: '## In the middle\n\nLook at the failures.\n\n## At the end' }],
      'a-part-less': [{ find: '\n\n## At the end\n\nSay what is open. Say it twice.', put: '' }],
      'a-long-line': [{ find: '', put: long }],
      'stars-for-a-list': [{ find: 'Say it twice.', put: 'Say it twice.\n\n* with stars\n* and   spaces  ' }],
    }
    const names = Object.keys(edits)
    for (let night = 0; night < names.length; night += 3) {
      const some = names.slice(night, night + 3)
      const { p, ids } = await x.withProposals(
        ...some.map((name) => async (p: Project) => {
          await aSkill(p, name, text)
          return { kind: 'change_skill', skill: name, edits: edits[name] }
        }),
      )
      for (const [i, name] of some.entries()) {
        // a fresh minute of rate limits
        x.w.clock.now += 61_000
        const before = (await x.skillOf(p, name)).markdown
        const shown = await x.proposal(p, ids[i]!)
        expect([name, (await x.accept(p, ids[i]!)).status]).toEqual([name, 200])
        const after = (await x.skillOf(p, name)).markdown
        expect([name, after]).not.toEqual([name, before])
        expect([name, shown.linesLeft, sorted(shown.lines)]).toEqual([name, 0, sorted(lines(before, after)).map((l) => (l.includes('longest line') ? `${l.slice(0, l.indexOf(':') + 1 + SKILL_LEARNING_LIMITS.lineChars)}…` : l))])
        expect(shown.change).toMatchObject({ before, after })
        expect([name, (await x.goBack(p, ids[i]!)).status]).toEqual([name, 200])
        expect([name, (await x.skillOf(p, name)).markdown]).toEqual([name, before])
      }
    }
  })

  test('two proposals for the same skill: the second is shown on the new text, and the first goes back only after it', async () => {
    const [one, two] = ['Write the unit behind each value.', 'Link the decision it rests on.']
    const { p, ids } = await x.withProposals((p) => x.addsALine(p, one), (p) => x.addsALine(p, two))
    const [a, b] = ids as [string, string]
    const start = await x.skillOf(p)
    // both were looked at before one of them was accepted
    const seen = await x.proposal(p, b)
    expect((await x.accept(p, a)).status).toBe(200)
    expect(says(await x.accept(p, b, x.P.editor, { revision: seen.revision! }))).toEqual([409, 'stale_revision', null])
    const again = await x.proposal(p, b)
    expect(again.lines).toEqual([{ mark: 'added', text: two }])
    expect(again.change).toMatchObject({ fits: true, before: (await x.skillOf(p)).markdown })
    expect((await x.accept(p, b)).status).toBe(200)
    const both = (await x.skillOf(p)).markdown
    expect([one, two].map((l) => both.includes(l))).toEqual([true, true])

    expect((await x.proposal(p, a)).goBackUntil).toBeNull()
    expect(says(await x.goBack(p, a))).toEqual([409, 'conflict', 'changed_since'])
    expect((await x.skillOf(p)).markdown).toBe(both)
    expect((await x.goBack(p, b)).status).toBe(200)
    // the text is the one that the first proposal made again: it goes back too
    expect((await x.goBack(p, a)).status).toBe(200)
    expect((await x.skillOf(p)).markdown).toBe(start.markdown)
  })

  test('the skill changed since: a change that still fits is shown on the new text, one that does not says so; a skill that is gone too', async () => {
    const { p, ids } = await x.withProposals(lineAdded, async (p) => {
      await aSkill(p, 'gone-soon', '# Gone soon\n\nWho decides?\n')
      return { kind: 'change_skill', skill: 'gone-soon', edits: [{ find: 'Who decides?', put: 'Who decides, by name?' }] }
    })
    const skill = await x.skillOf(p)
    const last = skill.markdown.trimEnd().split('\n').at(-1)!
    await x.write(skill.id, skill.markdown.replace(last, `Somebody wrote this meanwhile.\n\n${last}`))
    expect(says(await x.accept(p, ids[0]!, x.P.editor, { revision: skill.revision }))).toEqual([409, 'stale_revision', null])
    const fresh = await x.proposal(p, ids[0]!)
    expect(fresh).toMatchObject({ canAccept: true, lines: [{ mark: 'added', text: LINE }] })
    expect(fresh.change).toMatchObject({ fits: true, before: expect.stringContaining('Somebody wrote this meanwhile.') })
    // now the line that it stands on goes
    await x.write(skill.id, skill.markdown.replace(last, 'Another end.'))
    const off = await x.proposal(p, ids[0]!)
    expect(off).toMatchObject({ state: 'waits', canAccept: false, hinder: 'no_longer_fits', change: { fits: false, after: null }, lines: [{ mark: 'added', text: LINE }] })
    const now = await x.skillOf(p)
    expect(says(await x.accept(p, ids[0]!))).toEqual([409, 'conflict', 'no_longer_fits'])
    expect((await x.skillOf(p)).markdown).toBe(now.markdown)
    expect((await x.versionsOf(skill.id)).some((v) => v.name === PROPOSAL_VERSION_NAME)).toBe(false)

    const other = await x.skillOf(p, 'gone-soon')
    expect((await x.w.call(x.P.editor, 'DELETE', `${x.org}/spec-projects/${p.id}/skills/${other.id}`)).status).toBeLessThan(300)
    expect(await x.proposal(p, ids[1]!)).toMatchObject({ canAccept: false, hinder: 'gone' })
    expect(says(await x.accept(p, ids[1]!, x.P.editor, { revision: other.revision }))).toEqual([409, 'conflict', 'gone'])
    // both can be rejected all the same
    for (const id of ids) expect((await x.reject(p, id, { reason: REASON })).body).toMatchObject({ state: 'rejected', reason: REASON })
  })

  test('pressing twice and two people at once: it happens once, and nobody gets an error 500', async () => {
    const { p, ids } = await x.withProposals(lineAdded, (p) => x.addsALine(p, 'Write the unit behind each value.'), (p) => x.addsALine(p, 'Link the decision it rests on.'))
    const [a, b, c] = ids as [string, string, string]
    const { id: skillId, revision } = await x.skillOf(p)
    const same = await Promise.all([1, 2, 3].map(() => x.accept(p, a, x.P.editor, { revision })))
    expect(same.map((r) => r.status).filter((s) => s === 200).length).toBeGreaterThanOrEqual(1)
    for (const r of same.filter((r) => r.status !== 200)) expect(says(r)).toEqual([409, 'conflict', 'being_decided'])
    expect((await x.skillOf(p)).markdown.split(LINE)).toHaveLength(2)
    // the same press later changes nothing and answers with what is there
    const later = await x.accept(p, a, x.P.editor, { revision })
    expect([later.status, later.body.state]).toEqual([200, 'accepted'])
    expect((await x.versionsOf(skillId)).filter((v) => v.name === PROPOSAL_VERSION_NAME)).toHaveLength(1)

    const seen = (await x.skillOf(p)).revision
    const two = await Promise.all([x.accept(p, b, x.P.editor, { revision: seen }), x.accept(p, b, x.P.admin, { revision: seen })])
    expect(two.map((r) => r.status).toSorted()).toEqual([200, 409])
    const lost = two.find((r) => r.status === 409)!
    expect(['being_decided', null]).toContain(says(lost)[2])
    expect(['conflict', 'already_decided']).toContain(says(lost)[1]!)
    expect(says(await x.accept(p, b, two[0]!.status === 200 ? x.P.admin : x.P.editor, { revision: seen }))).toEqual([409, 'already_decided', null])

    // one accepts while the other rejects
    const now = (await x.skillOf(p)).revision
    const mixed = await Promise.all([x.accept(p, c, x.P.editor, { revision: now }), x.reject(p, c, { reason: REASON }, x.P.admin)])
    expect(mixed.map((r) => r.status).toSorted()).toEqual([200, 409])
    expect((await x.proposal(p, c)).state).toBe(mixed[0]!.status === 200 ? 'accepted' : 'rejected')
    expect((await x.skillOf(p)).markdown.includes('Link the decision it rests on.')).toBe(mixed[0]!.status === 200)

    // and two take one back
    const back = await Promise.all([x.goBack(p, mixed[0]!.status === 200 ? c : b, x.P.editor), x.goBack(p, mixed[0]!.status === 200 ? c : b, x.P.admin)])
    expect(back.map((r) => r.status).toSorted()).toEqual([200, 409])
  })

  test('the server went away while it accepted: nobody else gets in for a minute, then the next press finishes it, without doing it twice', async () => {
    const { p, ids } = await x.withProposals(lineAdded, (p) => x.addsALine(p, 'Write the unit behind each value.'))
    const [a, b] = ids as [string, string]
    const start = await x.skillOf(p)
    expect((await x.accept(p, a)).status).toBe(200)
    const done = await x.skillOf(p)
    const versions = (await x.versionsOf(start.id)).length
    // as it stands when the text was changed and the proposal does not know yet
    const halfway = (at: number) => x.w.t.admin`update skill_proposals set state = 'waits', decided_by = null, decided_at = null, before_version_id = null, applying_at = ${new Date(at)} where id = ${a}`
    await halfway(x.w.clock.now - 10_000)
    expect(says(await x.accept(p, a, x.P.admin))).toEqual([409, 'conflict', 'being_decided'])
    expect(says(await x.reject(p, a))).toEqual([409, 'conflict', 'being_decided'])
    await halfway(x.w.clock.now - 61_000)
    const healed = await x.accept(p, a, x.P.admin)
    expect([healed.status, healed.body.state, healed.body.decidedBy.id]).toEqual([200, 'accepted', x.P.admin.userId])
    expect([(await x.skillOf(p)).markdown, (await x.versionsOf(start.id)).length]).toEqual([done.markdown, versions])
    expect((await x.goBack(p, a)).status).toBe(200)
    expect((await x.skillOf(p)).markdown).toBe(start.markdown)

    // it went away before the text was changed: the version that it had kept goes, and the change is made
    const lost = Bun.randomUUIDv7()
    await x.w.t.admin`
      insert into spec_document_versions (id, org_id, document_id, project_id, kind, name, markdown, markdown_sha256, created_at)
      values (${lost}, ${x.A}, ${start.id}, ${p.id}, 'import', ${PROPOSAL_VERSION_NAME}, 'half', ${'0'.repeat(64)}, ${new Date(x.w.clock.now - 61_000)})`
    await x.w.t.admin`update skill_proposals set version_id = ${lost}, applying_at = ${new Date(x.w.clock.now - 61_000)} where id = ${b}`
    expect((await x.accept(p, b)).status).toBe(200)
    expect((await x.skillOf(p)).markdown).toContain('Write the unit behind each value.')
    expect((await x.versionsOf(start.id)).map((v) => v.id)).not.toContain(lost)
  })

  /** Runs `press`; just before its transaction `name` begins, `other` happens, more than a minute later. */
  async function stoodStill(press: () => Promise<Answer>, name: string, other: () => Promise<unknown>): Promise<Answer> {
    const db = x.w.t.db
    const withOrg = db.withOrg
    let begun = false
    db.withOrg = (async (...args: Parameters<typeof withOrg>) => {
      if (!begun && args[2]?.name === name) {
        begun = true
        x.w.clock.now += 61_000
        await other()
      }
      return withOrg.apply(db, args)
    }) as typeof withOrg
    try {
      return await press()
    } finally {
      db.withOrg = withOrg
      expect(begun).toBe(true)
    }
  }

  test('a server that stood still for longer than a minute writes over nobody who decided since', async () => {
    const { p, ids } = await x.withProposals(lineAdded, (p) => x.addsALine(p, 'Write the unit behind each value.'), (p) => x.addsALine(p, 'Link the decision it rests on.'))
    const [a, b, c] = ids as [string, string, string]
    const start = await x.skillOf(p)
    // before it changed the text: somebody else accepts it, and what they accepted still goes back in one press
    const late = await stoodStill(() => x.accept(p, a), 'specs.versions.restore.prepare', async () => expect((await x.accept(p, a, x.P.admin)).status).toBe(200))
    expect(late.status).toBeGreaterThanOrEqual(400)
    const kept = await x.proposal(p, a)
    expect([kept.state, kept.decidedBy?.id, kept.goBackUntil]).toEqual(['accepted', x.P.admin.userId, expect.any(String)])
    expect((await x.goBack(p, a, x.P.admin)).status).toBe(200)
    expect((await x.skillOf(p)).markdown).toBe(start.markdown)
    // after it changed the text: somebody else finds that it is there, and takes it back
    const undone = await stoodStill(() => x.accept(p, b), 'specs.skill_proposals.accept.done', async () => {
      expect((await x.accept(p, b, x.P.admin)).body).toMatchObject({ state: 'accepted', decidedBy: { id: x.P.admin.userId } })
      expect((await x.goBack(p, b, x.P.admin)).status).toBe(200)
    })
    expect([undone.status, undone.body.state, undone.body.decidedBy.id]).toEqual([200, 'taken_back', x.P.admin.userId])
    expect((await x.skillOf(p)).markdown).toBe(start.markdown)
    // and while it takes one back
    expect((await x.accept(p, c)).status).toBe(200)
    const back = await stoodStill(() => x.goBack(p, c), 'specs.versions.restore.prepare', async () => expect((await x.goBack(p, c, x.P.admin)).status).toBe(200))
    expect(back.status).toBeGreaterThanOrEqual(400)
    expect(await x.proposal(p, c)).toMatchObject({ state: 'taken_back', decidedBy: { id: x.P.admin.userId } })
    expect((await x.skillOf(p)).markdown).toBe(start.markdown)
  })

  test('the server went away after the text was changed: a rejection says that it was accepted, by whom, and it goes back in one press', async () => {
    const { p, ids } = await x.withProposals(lineAdded)
    const start = await x.skillOf(p)
    expect((await x.accept(p, ids[0]!)).status).toBe(200)
    await x.w.t.admin`update skill_proposals set state = 'waits', decided_by = null, decided_at = null, before_version_id = null, applying_at = ${new Date(x.w.clock.now - 61_000)} where id = ${ids[0]!}`
    const answer = await x.reject(p, ids[0]!, { reason: REASON }, x.P.admin)
    expect([answer.status, answer.body.state, answer.body.decidedBy.id, answer.body.reason]).toEqual([200, 'accepted', x.P.editor.userId, null])
    expect((await x.goBack(p, ids[0]!, x.P.admin)).status).toBe(200)
    expect((await x.skillOf(p)).markdown).toBe(start.markdown)
  })

  test('the change cannot be made: nothing is left of it, and it can be tried again', async () => {
    const { p, ids } = await x.withProposals(lineAdded)
    const skill = await x.skillOf(p)
    const versions = await x.versionsOf(skill.id)
    // a skill that somebody protects meanwhile cannot be written: here its project is archived
    await x.w.t.admin`update spec_projects set archived_at = now() where id = ${p.id}`
    try {
      expect((await x.accept(p, ids[0]!, x.P.editor, { revision: skill.revision })).status).toBeGreaterThanOrEqual(400)
    } finally {
      await x.w.t.admin`update spec_projects set archived_at = null where id = ${p.id}`
    }
    expect([(await x.skillOf(p)).markdown, await x.versionsOf(skill.id)]).toEqual([skill.markdown, versions])
    expect(await x.proposal(p, ids[0]!)).toMatchObject({ state: 'waits', canAccept: true })
    expect((await x.accept(p, ids[0]!)).status).toBe(200)
  })

  test('the last step fails, after the version was made: accepting and going back leave nothing behind, and work a minute later', async () => {
    const { p, ids } = await x.withProposals(lineAdded)
    const skill = await x.skillOf(p)
    const versions = await x.versionsOf(skill.id)
    // so many texts brought back within a minute that the next one is refused
    const { limit, windowSeconds } = VERSION_RATES.restore
    const tooMany = async () => {
      for (let i = 0; i <= limit; i++) await x.w.deps.rateLimitStore!.hit(`specs.versions.restore:user:${x.P.editor.userId}`, limit, windowSeconds)
    }
    await tooMany()
    expect((await x.accept(p, ids[0]!)).status).toBe(429)
    expect([(await x.skillOf(p)).markdown, await x.versionsOf(skill.id)]).toEqual([skill.markdown, versions])
    expect(await x.proposal(p, ids[0]!)).toMatchObject({ state: 'waits', canAccept: true })
    // nobody has to wait for the one who failed
    expect((await x.accept(p, ids[0]!, x.P.owner)).status).toBe(200)

    const changed = await x.skillOf(p)
    x.w.clock.now += 1000 * windowSeconds + 1000
    await tooMany()
    expect((await x.goBack(p, ids[0]!)).status).toBe(429)
    expect((await x.skillOf(p)).markdown).toBe(changed.markdown)
    expect(await x.proposal(p, ids[0]!)).toMatchObject({ state: 'accepted', goBackUntil: expect.any(String) })
    expect((await x.goBack(p, ids[0]!, x.P.owner)).status).toBe(200)
    expect((await x.skillOf(p)).markdown).toBe(skill.markdown)
  })

  test('going back: for 30 days, not after a later change, not what nobody accepted; the versions bring the old text back always', async () => {
    const { p, ids } = await x.withProposals(lineAdded, (p) => x.addsALine(p, 'Write the unit behind each value.'), (p) => x.addsALine(p, 'Link the decision it rests on.'))
    const [a, waits, rejected] = ids as [string, string, string]
    const start = await x.skillOf(p)
    expect(says(await x.goBack(p, waits))).toEqual([409, 'conflict', 'not_accepted'])
    expect((await x.reject(p, rejected)).status).toBe(200)
    expect(says(await x.goBack(p, rejected))).toEqual([409, 'already_decided', null])

    expect((await x.accept(p, a)).status).toBe(200)
    const accepted = (days: number) => x.w.t.admin`update skill_proposals set decided_at = ${new Date(x.w.clock.now - days * DAY)} where id = ${a}`
    await accepted(30)
    expect((await x.proposal(p, a)).goBackUntil).toBeNull()
    expect(says(await x.goBack(p, a))).toEqual([409, 'conflict', 'too_late'])
    // the version before is there all the same
    const before = (await x.versionsOf(start.id)).find((v) => v.markdown === start.markdown)!
    expect(before).toBeDefined()
    await accepted(29.99)
    expect((await x.proposal(p, a)).goBackUntil).not.toBeNull()
    expect((await x.goBack(p, a)).status).toBe(200)
    // twice by the same person: nothing more; by another one: it is told
    expect((await x.goBack(p, a)).status).toBe(200)
    expect(says(await x.goBack(p, a, x.P.admin))).toEqual([409, 'already_decided', null])
    // what was taken back is not accepted again
    expect(says(await x.accept(p, a, x.P.editor, { revision: 1 }))).toEqual([409, 'already_decided', null])
  })
})

describe('the other kinds', () => {
  const NEW = { name: 'failure-cases', title: 'Failure cases', description: 'When a step can fail: what to write about it.', category: 'requirements', text: 'Ask for each step what happens when it fails.' }

  test('a new skill: made with the shown lines, and gone again; one that somebody changed stays', async () => {
    const { p, ids } = await x.withProposals(() => ({ kind: 'new_skill', newSkill: NEW }), () => ({ kind: 'new_skill', newSkill: { ...NEW, name: 'real-examples', title: 'Real examples', description: 'When somebody asks for an example: how it looks.', text: 'Give an example with real amounts.' } }))
    const [a, b] = ids as [string, string]
    const shown = await x.proposal(p, a)
    expect(shown).toMatchObject({ canAccept: true, revision: null, lines: [{ mark: 'added', text: '# Failure cases' }, { mark: 'added', text: NEW.text }] })
    const r = await x.accept(p, a, x.P.editor, {})
    expect([r.status, r.body.state]).toEqual([200, 'accepted'])
    const made = await x.skillOf(p, 'failure-cases')
    expect([made.title, made.markdown.includes(NEW.text), r.body.skillName]).toEqual([NEW.title, true, 'failure-cases'])
    expect((await x.accept(p, a, x.P.editor, {})).status).toBe(200)
    expect((await x.goBack(p, a)).body).toMatchObject({ state: 'taken_back' })
    expect(await x.skillOf(p, 'failure-cases').catch(() => null)).toBeNull()

    expect((await x.accept(p, b, x.P.editor, {})).status).toBe(200)
    const kept = await x.skillOf(p, 'real-examples')
    await x.write(kept.id, `${kept.markdown.trimEnd()}\n\nMia wrote this.\n`)
    expect((await x.proposal(p, b)).goBackUntil).toBeNull()
    expect(says(await x.goBack(p, b))).toEqual([409, 'conflict', 'changed_since'])
    expect((await x.skillOf(p, 'real-examples')).markdown).toContain('Mia wrote this.')
  })

  test('a new skill whose name is taken meanwhile', async () => {
    const { p, ids } = await x.withProposals(() => ({ kind: 'new_skill', newSkill: NEW }))
    await aSkill(p, NEW.name, '# Mine\n\nWritten by hand.\n')
    expect(await x.proposal(p, ids[0]!)).toMatchObject({ canAccept: false, hinder: 'name_taken' })
    expect(says(await x.accept(p, ids[0]!, x.P.editor, {}))).toEqual([409, 'conflict', 'name_taken'])
    expect((await x.skillOf(p, NEW.name)).markdown).toContain('Written by hand.')
  })

  test('a removal of a skill: deleted, and back again byte for byte; a skill that nobody has any more', async () => {
    const { p, ids } = await x.withProposals(() => ({ kind: 'remove_skill', skill: 'review-design' }), () => ({ kind: 'remove_skill', skill: 'review-requirements' }))
    const before = await x.skillOf(p, 'review-design')
    expect(await x.proposal(p, ids[0]!)).toMatchObject({ canAccept: true, lines: [], skillName: 'review-design' })
    expect((await x.accept(p, ids[0]!, x.P.editor, {})).status).toBe(200)
    expect(await x.skillOf(p, 'review-design').catch(() => null)).toBeNull()
    expect((await x.goBack(p, ids[0]!)).status).toBe(200)
    expect(await x.skillOf(p, 'review-design')).toMatchObject({ id: before.id, markdown: before.markdown, title: before.title })
    expect((await x.w.call(x.P.editor, 'DELETE', `${x.org}/spec-projects/${p.id}/skills/${(await x.skillOf(p)).id}`)).status).toBeLessThan(300)
    expect(says(await x.accept(p, ids[1]!, x.P.editor, {}))).toEqual([409, 'conflict', 'gone'])
  })

  test('an automation that nobody needs is switched off, never deleted, and on again', async () => {
    let weekly = ''
    const { p, ids } = await x.withProposals(async (p) => {
      weekly = await x.place.automation(p, x.P.owner, 'Weekly look')
      await x.w.t.admin`update automations set enabled = true where id = ${weekly}`
      return { kind: 'remove_automation', automation: weekly }
    })
    expect((await x.accept(p, ids[0]!, x.P.editor, {})).status).toBe(200)
    expect(await automationOf(weekly)).toMatchObject({ enabled: false })
    expect((await x.goBack(p, ids[0]!)).status).toBe(200)
    expect(await automationOf(weekly)).toMatchObject({ enabled: true })
  })

  test('an automation for one person: only they set it up, and it runs as them; others send it to them, once', async () => {
    const { p, id } = await forMia()
    const forEditor = await x.proposal(p, id)
    expect(forEditor).toMatchObject({ forUser: { id: x.P.mia.userId }, canAccept: false, hinder: 'not_yours', canSend: true, canRecommend: true, sentAt: null, schedule: { cron: DAILY.cron, timezone: DAILY.timezone }, lines: [{ mark: 'added', text: DAILY.instructions }] })
    for (const who of [x.P.editor, x.P.admin, x.P.owner]) expect([who.userId, (await x.accept(p, id, who, {})).status]).toEqual([who.userId, 403])
    expect((await x.w.t.admin`select id from automations where project_id = ${p.id}`).length).toBe(1)

    const told = async () => ((await x.w.t.admin`select user_id as who, actor_id as by, payload from notifications where type = 'specs.skill_proposal.for_you' and payload ->> 'proposalId' = ${id}`) as Array<{ who: string; by: string; payload: Record<string, unknown> }>)
    const sent = await Promise.all([x.send(p, id), x.send(p, id, x.P.admin)])
    expect(sent.map((r) => r.status)).toEqual([200, 200])
    expect(await told()).toEqual([{ who: x.P.mia.userId, by: expect.any(String), payload: expect.objectContaining({ projectId: p.id, projectKey: p.key }) }])
    expect(await x.proposal(p, id)).toMatchObject({ canSend: false, sentAt: expect.any(String) })
    expect(says(await x.send(p, id, x.P.viewer))[0]).toBe(403)

    const mine = await x.proposal(p, id, x.P.mia)
    expect(mine).toMatchObject({ canAccept: true, canSend: false })
    const r = await x.accept(p, id, x.P.mia, {})
    expect(r.status).toBe(200)
    expect(await automationOf(r.body.madeAutomationId)).toEqual({ name: DAILY.name, enabled: true, runAs: x.P.mia.userId, by: x.P.mia.userId })
    expect((await x.accept(p, id, x.P.mia, {})).body.madeAutomationId).toBe(r.body.madeAutomationId)
    expect((await x.w.t.admin`select id from automations where project_id = ${p.id}`).length).toBe(2)
    expect((await x.goBack(p, id, x.P.mia)).status).toBe(200)
    expect(await automationOf(r.body.madeAutomationId)).toMatchObject({ enabled: false })
  })

  test('nothing to send: a skill, one of ones own, and one that was decided', async () => {
    const { p, ids } = await x.withProposals(lineAdded)
    expect(says(await x.send(p, ids[0]!))).toEqual([409, 'conflict', 'not_for_somebody'])
    const mia = await forMia()
    expect(says(await x.send(mia.p, mia.id, x.P.mia))).toEqual([409, 'conflict', 'not_for_somebody'])
    expect((await x.reject(mia.p, mia.id, {}, x.P.mia)).status).toBe(200)
    expect(says(await x.send(mia.p, mia.id))).toEqual([409, 'already_decided', null])
  })
})

describe('who may', () => {
  test('a Viewer and a Commenter see it and cannot accept; a Commenter recommends it, and takes that back', async () => {
    const { p, ids } = await x.withProposals(lineAdded)
    const id = ids[0]!
    const { revision, markdown } = await x.skillOf(p)
    const as = async (who: Person) => {
      const s = await x.proposal(p, id, who)
      return [s.canAccept, s.canDecide, s.canRecommend, s.hinder, s.lines.length]
    }
    expect([await as(x.P.viewer), await as(x.P.commenter), await as(x.P.editor)]).toEqual([
      [false, false, false, 'no_right', 1],
      [false, false, true, 'no_right', 1],
      [true, true, false, null, 1],
    ])
    for (const who of [x.P.viewer, x.P.commenter]) {
      for (const r of [await x.accept(p, id, who, { revision }), await x.goBack(p, id, who), await x.reject(p, id, {}, who), await x.tryIt(p, id, who), await x.send(p, id, who)]) expect([r.status, r.body.error.code]).toEqual([403, 'forbidden'])
    }
    expect((await x.recommend(p, id, x.P.viewer)).status).toBe(403)
    const both = await Promise.all([x.recommend(p, id, x.P.commenter), x.recommend(p, id, x.P.commenter)])
    expect(both.map((r) => [r.status, r.body.recommended])).toEqual([[200, { people: 1, byMe: true }], [200, { people: 1, byMe: true }]])
    expect((await x.proposal(p, id)).recommended).toEqual({ people: 1, byMe: false })
    expect(says(await x.recommend(p, id, x.P.editor))).toEqual([409, 'conflict', 'can_accept'])
    expect((await x.recommend(p, id, x.P.commenter, false)).body.recommended).toEqual({ people: 0, byMe: false })
    expect((await x.recommend(p, id, x.P.commenter, false)).status).toBe(200)
    expect((await x.recommend(p, id, x.P.commenter)).status).toBe(200)
    expect((await x.skillOf(p)).markdown).toBe(markdown)
    expect((await x.accept(p, id)).body.recommended).toEqual({ people: 1, byMe: false })
    expect(says(await x.recommend(p, id, x.P.commenter, false))).toEqual([409, 'already_decided', null])
    expect(await x.auditOf(id)).toEqual(['made', 'recommended', 'recommended', 'recommended', 'accepted'])
  })

  test('somebody of another organisation, a person without the project, nobody, and another project of the same person: not found, and nothing changes', async () => {
    const { p, ids } = await x.withProposals(lineAdded)
    const other = await x.project()
    const skill = await x.skillOf(p)
    const paths = ['accept', 'go-back', 'reject', 'recommend', 'send', 'try'] as const
    const bodies: Record<string, unknown> = { accept: { revision: skill.revision }, recommend: { recommend: true } }
    for (const who of [x.P.outsider, x.P.elsewhere]) {
      for (const what of paths) expect([what, (await x.w.call(who, 'POST', `${x.org}/spec-projects/${p.id}/skill-proposals/${ids[0]}/${what}`, bodies[what] ?? {})).status]).toEqual([what, 404])
      for (const what of ['', '/try']) expect([what, (await x.w.call(who, 'GET', `${x.org}/spec-projects/${p.id}/skill-proposals/${ids[0]}${what}`)).status]).toEqual([what, 404])
      // the same ids below the organisation that the outsider does own
      expect((await x.w.call(who, 'POST', `/api/v1/orgs/${x.B}/spec-projects/${p.id}/skill-proposals/${ids[0]}/accept`, bodies.accept)).status).toBe(404)
    }
    for (const what of paths) {
      expect([what, (await x.w.call(null, 'POST', `${x.org}/spec-projects/${p.id}/skill-proposals/${ids[0]}/${what}`, bodies[what] ?? {})).status]).toEqual([what, 401])
      expect([what, (await x.w.call(x.P.editor, 'POST', `${x.org}/spec-projects/${other.id}/skill-proposals/${ids[0]}/${what}`, bodies[what] ?? {})).status]).toEqual([what, 404])
      expect([what, (await x.w.call(x.P.editor, 'POST', `${x.org}/spec-projects/${p.id}/skill-proposals/${Bun.randomUUIDv7()}/${what}`, bodies[what] ?? {})).status]).toEqual([what, 404])
    }
    expect((await x.skillOf(p)).markdown).toBe(skill.markdown)
    expect(await x.proposal(p, ids[0]!)).toMatchObject({ state: 'waits', recommended: { people: 0 }, sentAt: null })
  })

  test('wrong input: refused with the field, and nothing changes', async () => {
    const { p, ids } = await x.withProposals(lineAdded)
    const path = `${x.org}/spec-projects/${p.id}/skill-proposals/${ids[0]}`
    for (const [what, body, field] of [
      ['accept', {}, 'revision'],
      ['accept', { revision: 'one' }, 'revision'],
      ['accept', { revision: 1.5 }, 'revision'],
      ['accept', { revision: -1 }, 'revision'],
      ['accept', { revision: 1, force: true }, 'force'],
      ['recommend', {}, 'recommend'],
      ['recommend', { recommend: 'yes' }, 'recommend'],
      ['reject', { reason: 'x'.repeat(SKILL_LEARNING_LIMITS.reasonChars + 1) }, 'reason'],
    ] as Array<[string, unknown, string]>) {
      const r = await x.w.call(x.P.editor, 'POST', `${path}/${what}`, body)
      expect([what, r.status, r.text.includes(field)]).toEqual([what, 400, true])
    }
    expect((await x.w.call(x.P.editor, 'POST', `${x.org}/spec-projects/${p.id}/skill-proposals/not-an-id/accept`, { revision: 1 })).status).toBe(400)
    expect((await x.w.call(x.P.editor, 'POST', `${path}/reject`, { reason: 'x'.repeat(2_000_000) })).status).toBe(413)
    expect((await x.proposal(p, ids[0]!)).state).toBe('waits')
  })
})

test('the list: what waits first and counted, then what was decided, the last decision first', async () => {
  const { p, ids } = await x.withProposals(lineAdded, (p) => x.addsALine(p, 'Write the unit behind each value.'), (p) => x.addsALine(p, 'Link the decision it rests on.'))
  const [a, b, c] = ids as [string, string, string]
  expect((await x.accept(p, a)).status).toBe(200)
  x.w.clock.now += 1000
  expect((await x.reject(p, c, { reason: REASON })).status).toBe(200)
  const all = await x.listed(p, x.P.viewer)
  expect(all.waiting).toBe(1)
  expect(all.items.filter((i) => i.state === 'waits').map((i) => i.id)).toEqual([b])
  const decided = await x.listed(p, x.P.editor, '?state=decided')
  expect(decided.items.map((i) => i.id)).toEqual([c, a])
  expect(decided.items[1]).toMatchObject({ state: 'accepted', goBackUntil: expect.any(String) })
  expect((await x.listed(p, x.P.viewer, '?state=decided')).items[1]!.goBackUntil).toBeNull()
})
