/** The conversations of the area `finance` with the made-up Vertex AI Sessions beside them, as the program puts the parts together. */
import { sealSetting } from '../../area-settings/index.ts'
import {
  beginService, leaveService, MemoryCarrier, MemoryServiceDesk, MemoryServices, type OpenService, ServiceIdentities, setTalks, settingOfService, type TalkService, takeServiceSettingAway,
} from '../../agent-memory/index.ts'
import { pause, systemClock } from '../../clock/index.ts'
import { createContentChecks, forgottenValues, mayLeave } from '../../content-checks/index.ts'
import type { Clock, WhyNotTo } from '../../contracts/index.ts'
import { KEYS } from '../../runs/__tests__/world.ts'
import { addSetting, type AreaTx, getNewestSetting, holdSettings } from '../../store/index.ts'
import { madeUpMemoryBank } from '../../testing/index.ts'
import { OutsideTalks, talksElsewhere } from '../index.ts'
import { TalkTexts } from '../texts.ts'
import type { TalkWorld } from './world.ts'

/** A clock that runs so many times as fast as that of the machine, and shows the same in each program that knows its beginning. */
export function clockFrom({ shows, at, times }: { shows: number; at: number; times: number }): Clock {
  const now = () => new Date(shows + (Date.now() - at) * times)
  return { now, waitUntil: (time, signal) => pause(systemClock, Math.max(0, (time.getTime() - now().getTime()) / times), signal) }
}

/** `isDirect`: another program reaches the service by its address on this machine, without a key. */
export async function sessionsWorld(t: TalkWorld, { withinMs = 2_000, clock = t.w.clock, isDirect = false }: { withinMs?: number; clock?: Clock; isDirect?: boolean } = {}) {
  const { store } = t.w.t
  const made = madeUpMemoryBank({ now: () => clock.now().getTime() })
  await made.service.open()
  const [errors, states, away]: [unknown[], string[], string[]] = [[], [], []]
  const now = { isStopped: false, withinMs, classed: null as { caseId: string; why: string } | null }
  const askedAbout: unknown[][] = []
  /** The case of the conversation has got a class whose texts may not go to this service (GRD-3). */
  const whyNotTo: WhyNotTo = async (...asked) => (askedAbout.push(asked), now.classed !== null && asked[1].textsOf?.includes(now.classed.caseId) ? now.classed.why : null)
  const outside = createContentChecks({ values: forgottenValues, policyOf: () => t.policy })
  const forOutside = (areaId: string, text: string): Promise<string | null> => mayLeave(outside, { areaId, caseId: 'memory', place: 'to_system', value: text })
  const identities = new ServiceIdentities({ fetch: made.fetch, clock: systemClock, env: made.env })
  const services = new MemoryServices({ store, clock, keys: KEYS, fetch: made.fetch, identities, isOn: () => true, forOutside, key: async () => made.key, withinMs: () => now.withinMs, onAway: (_area, why) => void away.push(why) })
  const newTalks = () => new OutsideTalks({ store, clock, keys: KEYS, texts: new TalkTexts(store.objects), forOutside, whyNotTo })
  /** Another program with the same database. */
  const newCarrier = () => new MemoryCarrier({
    store, clock, services, forOutside, talks: newTalks(), areas: () => ['finance'], isStopped: async () => now.isStopped, onOver: async () => {}, onReplaced: (tx, kinds) => takeServiceSettingAway(tx, { keys: KEYS, clock }, kinds),
    onError: (_area, error) => void errors.push(error), onState: (_area, what, details) => void states.push(`${what} ${details}`),
  })
  const carrier = newCarrier()
  const elsewhere = talksElsewhere(services, newTalks(), store)
  const never = new AbortController().signal
  const desk = new MemoryServiceDesk({ store, clock, ring: () => carrier.ring() })
  const change = (work: (tx: AreaTx, setting: number) => Promise<void>, talks: boolean) => store.inArea('finance', async (tx) => {
    const place = (await holdSettings(tx))!
    const value = { ...made.setting({ isDirect, isMachine: isDirect }), ...(talks && { talks: true }) }
    const row = { number: place.next, name: settingOfService('vertex'), value: value as never, replaces: (await getNewestSetting(tx, settingOfService('vertex')))?.number ?? null, backTo: null, by: 'adam', approvedBy: null, at: clock.now(), reason: 'The group has decided so.' }
    await addSetting(tx, { ...row, ...sealSetting(KEYS, 'finance', row) })
    await work(tx, place.next)
  })

  return {
    made, sessions: made.talks, does: made.talks.does, services, elsewhere, errors, states, away, now, askedAbout, desk, carrier, newCarrier,
    /** An administrator connects the service, with the conversations of the area or without them. */
    connect: (talks = true) => change(async (tx, setting) => {
      await beginService(tx, { kind: 'vertex', setting, at: clock.now() })
      await setTalks(tx, 'vertex', talks ? { talks: true } : {}, clock.now())
    }, talks),
    keepTalks: (isOn: boolean) => change((tx) => setTalks(tx, 'vertex', isOn ? { talks: true } : {}, clock.now()), isOn),
    leave: () => store.inArea('finance', (tx) => leaveService(tx, 'vertex', clock.now())),
    round: (one = carrier) => one.round('finance', never),
    /** The service itself, without the carrier. */
    open: async () => (await services.withTalks('finance')) as OpenService & { talks: TalkService },
    state: async () => (await desk.state('finance')).now,
    /** What stands there, a session after the other. */
    there: () => made.talks.shown().map(({ id }) => made.talks.read(id)),
    close: () => made.service.close(),
  }
}
export type SessionsWorld = Awaited<ReturnType<typeof sessionsWorld>>
