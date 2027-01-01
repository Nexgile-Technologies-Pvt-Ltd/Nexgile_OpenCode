/**
 * Whether code may run for an area, and how its boxes are (SBX-1). An area has no code until its settings name the part `sealed_box`, and
 * then not before an administrator has turned it on, with a reason that stands in the record of the area.
 */
import type { AskedBoxes, BoxLimit, BoxState, Clock, ContentChecks, RunRecord, Stops, WhyNotTo } from '../contracts/index.ts'
import type { CodePlace, PlaceName } from '../outside-places/index.ts'
import { addAreaEvent } from '../record/index.ts'
import { type AreaActor, brokenOffToday, type CodeSwitchRow, getCodeSwitch, setCodeSwitch, type Store } from '../store/index.ts'

export interface CodeDeskOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  record: RunRecord
  content: ContentChecks
  stops: Stops
  /** The service that makes the boxes. Null: the settings name none, and no code runs. */
  boxes: AskedBoxes | null
  /** Where code of an area may run beside it, in an account of the customer (APP-4). Without it, nowhere. */
  outside?: { codeOf(areaId: string): (Pick<CodePlace, 'uses' | 'boxes'> & { name: PlaceName }) | null } | undefined
  /** Why nothing of this run may go to a system of that name: the class of its case (GRD-3). Without it, it may. */
  whyNotTo?: WhyNotTo
  /** Whether the settings turn this part on in an area. */
  isHere(areaId: string): boolean
}

export type CodeSwitch = CodeSwitchRow

export interface AreaCode {
  /** Null: nobody has ever turned it on. */
  switch: CodeSwitch | null
  /** `none`: the settings name no service. `silent`: nobody can say how it is. */
  service: BoxState | 'none' | 'silent'
  /** With `silent`: what it said instead. Null: it does not answer. */
  why: string | null
  /** Since midnight in the time zone of the area, by the limit that they came to. */
  brokenOff: Array<{ limit: BoxLimit; times: number }>
}

/** What the service allows changes with its settings alone, and it refuses a call that asks for more. */
const SERVICE_HOLDS_MS = 30_000

/** One of the places in which a program of an area may run. */
export interface PlaceForCode {
  boxes: AskedBoxes
  /** Code and files leave the network. */
  isOutside: boolean
  /** As it is called in the settings. Null: the own boxes. */
  name: PlaceName | null
  /** In which way the boxes are made there, and what a call may have at most. Null: the service does not answer. `now`: whatever it has said a moment ago. */
  service(options?: { now?: boolean }): Promise<Pick<BoxState, 'way' | 'limits'> | null>
}

export class CodeDesk {
  private known: { is: Pick<BoxState, 'way' | 'limits'>; until: number } | null = null

  constructor(readonly options: CodeDeskOptions) {}

  async look(areaId: string): Promise<AreaCode> {
    const { store, clock, boxes } = this.options
    const [there, own] = await Promise.all([boxes && (boxes.look?.() ?? boxes.state().then((state) => ({ state, why: null }))), store.inArea(areaId, async (tx) => ({ switch: await getCodeSwitch(tx), brokenOff: await brokenOffToday(tx, clock.now()) }), 'code.look')])
    if (there === null) return { ...own, service: 'none', why: null }
    return { ...own, service: there.state ?? 'silent', why: 'why' in there ? there.why : null }
  }

  /** `same`: it stood so already, and nothing was written. */
  async turn(areaId: string, isOn: boolean, reason: string, actor: AreaActor & { id: string }): Promise<'done' | 'same'> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      if (!(await setCodeSwitch(tx, { isOn, reason, by: actor.id, at: clock.now() }))) return 'same'
      await addAreaEvent(tx, clock, { type: isOn ? 'code.turned_on' : 'code.turned_off', v: 1, actor, details: { reason } })
      return 'done'
    }, 'code.turn')
  }

  /** Why no code runs for this area now, or null. It is asked before each call, so turning it off holds from the next one on. */
  async whyOff(areaId: string): Promise<{ code: 'not_here' | 'not_allowed'; message: string } | null> {
    const { store, isHere } = this.options
    if (!isHere(areaId)) return { code: 'not_here', message: 'This area has no sealed boxes: its settings do not turn them on.' }
    if (this.placesOf(areaId).length === 0) return { code: 'not_here', message: 'There is no sealed box on this server, and code never runs without one.' }
    const found = await store.inArea(areaId, (tx) => getCodeSwitch(tx), 'code.switch')
    return found?.isOn ? null : { code: 'not_allowed', message: 'No administrator of this area has allowed that code runs here.' }
  }

  /** Where a program of this area may run now: the next one takes what the one before cannot. Empty: nowhere. */
  placesOf(areaId: string): PlaceForCode[] {
    const { boxes, outside } = this.options
    const own: PlaceForCode[] = boxes ? [{ boxes, isOutside: false, name: null, service: (options) => this.service(boxes, options) }] : []
    const place = outside?.codeOf(areaId)
    if (!place) return own
    const there: PlaceForCode = { boxes: place.boxes, isOutside: true, name: place.name, service: () => place.boxes.state() }
    return place.uses === 'first' ? [there, ...own] : [...own, there]
  }

  private async service(boxes: AskedBoxes, { now = false }: { now?: boolean } = {}): Promise<Pick<BoxState, 'way' | 'limits'> | null> {
    if (!now && this.known && performance.now() < this.known.until) return this.known.is
    const state = await boxes.state()
    this.known = state && { is: { way: state.way, limits: state.limits }, until: performance.now() + SERVICE_HOLDS_MS }
    return state
  }
}
