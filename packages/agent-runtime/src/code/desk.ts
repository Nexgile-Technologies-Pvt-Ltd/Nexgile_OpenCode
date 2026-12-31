/**
 * Whether code may run for an area, and how its boxes are (SBX-1). An area has no code until its settings name the part `sealed_box`, and
 * then not before an administrator has turned it on, with a reason that stands in the record of the area.
 */
import type { AskedBoxes, BoxLimit, BoxState, Clock, ContentChecks, RunRecord, Stops } from '../contracts/index.ts'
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
  /** Whether the settings turn this part on in an area. */
  isHere(areaId: string): boolean
}

export type CodeSwitch = CodeSwitchRow

export interface AreaCode {
  /** Null: nobody has ever turned it on. */
  switch: CodeSwitch | null
  /** `none`: the settings name no service. `silent`: it does not answer. */
  service: BoxState | 'none' | 'silent'
  /** Since midnight in the time zone of the area, by the limit that they came to. */
  brokenOff: Array<{ limit: BoxLimit; times: number }>
}

/** What the service allows changes with its settings alone, and it refuses a call that asks for more. */
const SERVICE_HOLDS_MS = 30_000

export class CodeDesk {
  private known: { is: Pick<BoxState, 'way' | 'limits'>; until: number } | null = null

  constructor(readonly options: CodeDeskOptions) {}

  async look(areaId: string): Promise<AreaCode> {
    const { store, clock, boxes } = this.options
    const [state, own] = await Promise.all([boxes?.state(), store.inArea(areaId, async (tx) => ({ switch: await getCodeSwitch(tx), brokenOff: await brokenOffToday(tx, clock.now()) }), 'code.look')])
    return { ...own, service: boxes === null ? 'none' : (state ?? 'silent') }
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
    const { store, boxes, isHere } = this.options
    if (!isHere(areaId)) return { code: 'not_here', message: 'This area has no sealed boxes: its settings do not turn them on.' }
    if (boxes === null) return { code: 'not_here', message: 'There is no sealed box on this server, and code never runs without one.' }
    const found = await store.inArea(areaId, (tx) => getCodeSwitch(tx), 'code.switch')
    return found?.isOn ? null : { code: 'not_allowed', message: 'No administrator of this area has allowed that code runs here.' }
  }

  /** In which way the boxes are made, and what a call may have at most. Null: the service does not answer. `now`: whatever it has said a moment ago. */
  async service({ now = false }: { now?: boolean } = {}): Promise<Pick<BoxState, 'way' | 'limits'> | null> {
    if (!now && this.known && performance.now() < this.known.until) return this.known.is
    const state = (await this.options.boxes?.state()) ?? null
    this.known = state && { is: { way: state.way, limits: state.limits }, until: performance.now() + SERVICE_HOLDS_MS }
    return state
  }
}
