/**
 * The seven doors by which work comes into Cowork from outside, one after the other (epic DOR, #2295): nine people who may not start work try it at each of
 * them, seven of whom could until a moment ago and have a thread that works; and what the services outside send comes twice, 504 times in all. What each door
 * does besides is tested with that door. Against PostgreSQL, the made-up services and the made-up runner; run by `bun run test:platform every-door`.
 * `SHOW_DOORS=1` prints what each of the people read.
 */
import { useOwnRolesSwitch } from '@nexgile/db'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { LOOKS_ON } from '../../../infra/tests/doors-and-rules/rules.ts'
import { setSuspension } from '../src/admin/suspension.ts'
import { OWN_ROLES_FLAG } from '../src/authz/own-roles.ts'
import { type Asked, ENTRANCES, type Entrance, type Visitor } from './every-door/entrances.ts'
import { PERSON_OFF_JOB } from '../src/cowork/threads/person-off.ts'
import { expireGuests, guestExpiryEnv } from '../src/specs/guests/expiry.ts'
import { guestRows } from './helpers/guests.ts'
import { addMember, type Person, uniqueEmail } from './helpers/two-orgs.ts'

setDefaultTimeout(240_000)
const TICKETS = ['Jira', 'Linear']

describe.each(Object.entries(ENTRANCES))('%s', (name, open) => {
  let door: Entrance
  let workspaceId: string
  let keeper: Visitor
  let kept: Asked
  beforeAll(async () => {
    door = await open()
    const { w, orgId, owner, T } = door
    for (const key of [OWN_ROLES_FLAG, 'specs.guests', 'specs.project_guests']) {
      await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
    }
    for (const { deps } of door.copies) await deps.flags.reread()
    useOwnRolesSwitch((org) => w.deps.flags.isEnabled(OWN_ROLES_FLAG, { orgId: org }))
    await w.t.admin`delete from workspaces where org_id = ${orgId}`
    workspaceId = await T.workspace(owner, [door.repositoryId])
  }, 240_000)
  afterAll(async () => void (await door?.close()))

  const threads = async () =>
    (await door.w.t.admin`select id, state, error_code as why, acts_for as "actsFor" from cowork_threads where org_id = ${door.orgId} order by created_at, id`) as Array<{ id: string; state: string; why: string | null; actsFor: string }>
  /** What reached the made-up runner: threads, and messages to them. */
  const reached = () => [door.T.at.size, door.T.sends.length]
  const colleague = async (who: string): Promise<Person> => {
    const person = await door.w.signIn(uniqueEmail(`${who.replace(/[^a-z]+/gi, '-').toLowerCase()}`, 'a.test'))
    await addMember(door.w, door.orgId, person, 'editor')
    await door.w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${workspaceId}, ${door.orgId}, ${person.userId}, 'editor', ${door.owner.userId}, ${new Date(door.w.clock.now)})`
    return person
  }
  const byOwner = async (method: string, path: string, body?: unknown): Promise<any> => {
    const answer = await door.app.call(door.owner, method, `/api/v1/orgs/${door.orgId}${path}`, body)
    if (answer.status >= 300) throw new Error(`${method} ${path} answered ${answer.status} ${answer.text.slice(0, 400)}`)
    return answer.body
  }
  const suspend = (person: Person, isOff: boolean) => {
    const { deps } = door.w
    return setSuspension(
      { db: door.w.t.db, audit: deps.auditSink, notifier: deps.notifier, identity: deps.config.identity, logger: deps.logger, now: () => door.w.clock.now },
      { kind: 'user', email: person.email }, { suspend: isOff, reason: 'made up', operator: 'ops@nexgile.test' },
    )
  }

  test('whoever may, starts a thread and writes to it', async () => {
    keeper = await door.visitor(await colleague('keeper'))
    kept = await keeper.asks('Fix the red test in cart.test.ts.')
    await door.settle()
    expect((await threads()).map(({ state, actsFor }) => [state, actsFor])).toEqual([['working', keeper.person!.userId]])
    const before = reached()
    await keeper.writes(kept, 'Look at the rounding first.')
    await door.settle()
    expect(reached()).not.toEqual(before)
  })

  /** What takes the right from somebody who had it. */
  const LOST: Record<string, (person: Person) => Promise<unknown>> = {
    'only reads in the organisation': (person) => byOwner('PATCH', `/members/${person.userId}`, { role: 'viewer' }),
    'has a role of the company that starts no work': async (person) => {
      const role = await byOwner('POST', '/roles', { name: 'Looks on', description: '', rights: LOOKS_ON })
      await byOwner('POST', `/roles/${role.id}/holders`, { to: [{ kind: 'person', id: person.userId }] })
      await byOwner('PATCH', `/members/${person.userId}`, { role: 'viewer' })
    },
    'only reads in the workspace, where nobody makes a new one': async (person) => {
      door.T.flags['cloud.workspace.create'] = false
      await byOwner('PUT', `/workspaces/${workspaceId}/access/${person.userId}`, { role: 'viewer' })
    },
    'left the company': (person) => byOwner('DELETE', `/members/${person.userId}`),
    'left, and is a guest of one project now': async (person) => {
      await byOwner('DELETE', `/members/${person.userId}`)
      const projectId = Bun.randomUUIDv7()
      await door.w.t.admin.begin(async (tx) => {
        await tx`insert into spec_projects (id, org_id, key, name, visibility, created_by) values (${projectId}, ${door.orgId}, 'GUESTS', 'Guests', 'private', ${door.owner.userId})`
        await tx`insert into spec_project_members (project_id, org_id, user_id, role) values (${projectId}, ${door.orgId}, ${door.owner.userId}, 'owner')`
      })
      await guestRows(door.w.t.admin, { orgId: door.orgId, projectId, by: door.owner.userId, userId: person.userId, email: person.email, role: 'editor', now: door.w.clock.now })
    },
    'has an account that is switched off': (person) => suspend(person, true),
    'had the last day yesterday': (person) =>
      door.w.t.admin`update memberships set ends_at = now() - interval '1 minute' where org_id = ${door.orgId} and user_id = ${person.userId}`,
  }

  test.each(Object.entries(LOST))('whoever %s: what works for them stops, and nothing begins or is heard any more', async (what, lose) => {
    const person = await colleague(what.slice(0, 20))
    const visitor = await door.visitor(person)
    const own = await visitor.asks('Add up the orders of a day.')
    await door.settle()
    const began = (await threads()).filter(({ actsFor }) => actsFor === person.userId)
    expect(began.map(({ state }) => state)).toEqual(['working'])
    try {
      await lose(person)
      await door.T.jobs(PERSON_OFF_JOB)
      await door.settle()
      const now = async () => (await threads()).filter(({ actsFor }) => actsFor === person.userId).map(({ state }) => state)
      const after = await now()
      // whom the service outside takes the account for, it still takes it for
      await door.visitor(person)
      const [count, runner] = [(await threads()).length, reached()]
      const asked = await visitor.asks('Empty the cart after a day.')
      await door.settle()
      await visitor.writes(own, 'Do the weeks as well.')
      await door.settle()
      await visitor.writes(kept, 'Do the months as well.')
      await door.settle()
      if (process.env.SHOW_DOORS) console.log('DOOR', JSON.stringify([name, what, await asked.says()]))
      // a ticket is a talk of its project: who may start the agent there may answer it, and the thread hears whose words they are (docs/cloud/agents-in-tickets.md)
      const isHeard = TICKETS.includes(name) && what.includes('reads in the workspace')
      if (isHeard) expect(door.T.at.get((await threads())[0]!.id)!.told.at(-1)).toContain(' wrote in the ticket:')
      expect([(await threads()).length - count, reached()]).toEqual([0, isHeard ? [runner[0]!, runner[1]! + 1] : runner])
      // a last day is refused from its end on, and what goes on then ends within the minute
      if (what.includes('last day')) {
        await expireGuests(guestExpiryEnv(door.w.deps))
        await door.settle()
        expect(await now()).toEqual(['stopped'])
      } else expect(after).toEqual(['stopped'])
      expect(began.map(({ id }) => door.T.at.get(id)?.running)).toEqual([false])
    } finally {
      door.T.flags['cloud.workspace.create'] = true
    }
  })

  test.each(['is of another company', 'is somebody whom nobody knows'])('whoever %s: nothing begins or is heard', async (what) => {
    const visitor = what.startsWith('is of') ? await door.visitor(door.T.P.outsider) : await door.stranger()
    const [count, runner] = [(await threads()).length, reached()]
    const asked = await visitor.asks('Empty the cart after a day.')
    await door.settle()
    await visitor.writes(kept, 'Do the months as well.')
    await door.settle()
    if (process.env.SHOW_DOORS) console.log('DOOR', JSON.stringify([name, what, await asked.says()]))
    expect([(await threads()).length - count, reached()]).toEqual([0, runner])
  })

  /** What comes from outside comes a second time; each of these twice, with so many events. */
  const EACH = 18
  /** Everything that works has done its work, and an hour goes by: a door has limits for an hour. */
  const quiet = async () => {
    for (const { id, state } of await threads()) if (state === 'working') await door.T.say(id, door.T.report('finished', 'It adds up now.'))
    await door.settle()
    await door.later(61 * 60_000)
  }
  const TWICE: Record<string, (send: () => Promise<void>) => Promise<void>> = {
    'in the same moment': async (send) => {
      door.tap.isDouble = true
      await send()
      door.tap.isDouble = false
      await door.settle()
    },
    'before anybody worked on it': async (send) => {
      await send()
      await door.tap.again(door.tap.taken())
      await door.settle()
    },
    'while it works': async (send) => {
      await send()
      await door.settle()
      await door.tap.again(door.tap.taken())
      await door.settle()
    },
    'after it ended, an hour later': async (send) => {
      await send()
      await door.settle()
      await quiet()
      await door.tap.again(door.tap.taken())
      await door.settle()
    },
  }
  test.each(Object.entries(TWICE))(`${EACH} tasks that come twice, %s, are ${EACH} threads`, async (_when, twice) => {
    await quiet()
    // the same account may belong to somebody else since
    keeper = await door.visitor(keeper.person!)
    door.tap.taken()
    const [known, starts, sends] = [(await threads()).length, door.T.at.size, door.T.sends.length]
    const asked: Asked[] = []
    await twice(async () => {
      for (let i = 0; i < EACH; i++) asked.push(await keeper.asks(`Round the sum of order ${i + 1}.`))
    })
    expect([(await threads()).length - known, door.T.at.size - starts, door.T.sends.length - sends]).toEqual([EACH, EACH, 0])
    // a chat program takes one message after the other
    await door.later(60_000)
    const signs = await Promise.all(asked.map((one) => one.signs()))
    await quiet()
    // whoever asked reads one answer, and with the report one more where that is a message of its own
    expect(signs).toEqual(Array.from(signs, () => signs[0]!))
    for (const one of asked) expect(await one.signs()).toBeWithin(1, 3)
  })
})
