/**
 * The model that makes pictures for the agents of an area (FIL-6): the one that the settings name for the role `picture`, with `pictures`. It is asked with
 * the words that an agent has written, after the rules of the area have looked at them (`agent-step/picture-step.ts`), and nothing else of the case goes there.
 */
import { pause } from '../clock/index.ts'
import type { Decimal, ModelFailure, ModelName, ModelRequest, ModelUsage } from '../contracts/index.ts'
import { azureTokens } from '../models/azure.ts'
import type { ModelClientParts, ModelNotice } from '../models/client.ts'
import { sum } from '../models/decimal.ts'
import { googleAccess } from '../models/google-access.ts'
import { type ConnectionSettings, labelsInWords, lacksLabels, makesPictures, type ModelChoice, PICTURE_ROLE } from '../models/settings.ts'
import { type ModelStates, statesInMemory } from '../models/states.ts'
import { VectorProblem, type VectorProblemCode } from '../search/vectors.ts'
import { type MarkedPicture, markPicture } from './mark.ts'
import { askForPictures, canMakePictures, type PictureConnection, type PicturesAsked } from './vendors.ts'

/** Who asks: a run keeps the model that it began with. */
export type AsksForPictures = Pick<ModelRequest, 'areaId' | 'runId' | 'releaseDigest' | 'labels'>

export interface PictureModel {
  connection: string
  model: string
  /** What one picture costs at most, in US dollars. */
  usdOfOne: Decimal
  mostAtOnce: number
}

export type PicturesMade =
  | { kind: 'made'; pictures: MarkedPicture[]; model: ModelName; usage: ModelUsage; costUsd: Decimal }
  /** The vendor says no to these words, by its own rules. */
  | { kind: 'refused'; model: ModelName }
  /** A person has stopped the model or its connection. */
  | { kind: 'stopped'; stopId: string }
  /** `isAway`: another try after a while may go better. `mayHaveCost`: the vendor may have worked for it. The message is for people and for models. */
  | { kind: 'failed'; code: ModelFailure; message: string; isAway: boolean; mayHaveCost: boolean; retryAfterMs: number | null; model: ModelName | null }

export interface PictureModels {
  /**
   * The model that may make pictures for whoever asks. Null: the settings name none, the area does not work with files, or a rule keeps it from this agent,
   * which an operator hears.
   *
   * - Repeat: the same answer, until somebody changes the settings.
   * - Restart: nothing is kept.
   * - Cancel: does not concern it.
   */
  of(asks: AsksForPictures): Promise<PictureModel | null>
  /**
   * Has pictures made, each with the mark that a model has made it. A failure is an answer; it rejects only for a cancel. What may pass is asked again for a
   * few seconds. Words that the vendor refused are never sent again, and never others in their place.
   *
   * - Repeat: a second call costs money again, and gives other pictures. The caller keeps them.
   * - Restart: pictures that were not kept are lost and paid.
   * - Cancel: ends the call at the vendor and rejects with the reason of `signal`.
   */
  make(asks: AsksForPictures, asked: PicturesAsked, signal: AbortSignal): Promise<PicturesMade>
}

export interface PictureModelsParts extends Pick<ModelClientParts, 'settings' | 'secrets' | 'network' | 'classes' | 'refuses' | 'whyNot' | 'stops' | 'clock' | 'google' | 'azure' | 'staysAtItsAddress' | 'states' | 'counts'> {
  /** Whether the area works with files. */
  isOn(areaId: string): boolean
  tell(notice: ModelNotice): Promise<void>
}

const TRIES_AFTER_MS = [1_000, 4_000]
const LONGEST_WAIT_MS = 20_000
/** A vendor that says nothing for so long was at work, and a second call would be paid once more. */
const AT_WORK_MS = 60_000
const FAILURES: Readonly<Record<Exclude<VectorProblemCode, 'refused'>, ModelFailure>> = {
  stopped: 'stopped', not_there: 'not_set_up', away: 'server_error', not_allowed: 'not_allowed', model_gone: 'model_gone', too_many: 'rate_limited', bad_request: 'bad_request', bad_answer: 'broken_answer',
}
const TOLD: ReadonlySet<ModelFailure> = new Set(['not_set_up', 'not_allowed', 'model_gone'])
const AWAY: ReadonlySet<ModelFailure> = new Set(['server_error', 'rate_limited'])

type Chosen = { choice: ModelChoice; connection: PictureConnection }

export function createPictureModels(parts: PictureModelsParts): PictureModels {
  const { network, secrets, clock, stops, tell } = parts
  const states = parts.states ?? statesInMemory()
  const google = parts.google ?? googleAccess({ fetch: network.fetch, clock })
  const azure = parts.azure ?? azureTokens({ fetch: network.fetch, own: secrets, now: () => clock.now() })

  async function chosenFor(asks: AsksForPictures): Promise<Chosen | null> {
    const { areaId } = asks
    if (!parts.isOn(areaId)) return null
    const { areas, connections } = await parts.settings(asks)
    const roles = Object.hasOwn(areas, areaId) ? areas[areaId]! : {}
    const choice = Object.hasOwn(roles, PICTURE_ROLE) ? roles[PICTURE_ROLE]! : null
    if (choice === null || !makesPictures(PICTURE_ROLE, choice) || !Object.hasOwn(connections, choice.connection)) return null
    const connection = connections[choice.connection]!
    if (!canMakePictures(connection)) return null
    const why = await whyNever(asks, choice, connection)
    if (why === null) return { choice, connection }
    const about = { connection: choice.connection, model: choice.model }
    await tell({ areaId, code: 'not_for_agent', about, message: `The model "${choice.model}" of the connection "${choice.connection}" makes no pictures for this agent. ${why}` })
    return null
  }

  /** The same rules as for a model that writes. */
  async function whyNever({ areaId, labels, releaseDigest }: AsksForPictures, choice: ModelChoice, connection: ConnectionSettings): Promise<string | null> {
    const lacks = lacksLabels(connection, labels)
    if (lacks.length > 0) return `It lacks ${labelsInWords(lacks)}, which the agent asks for.`
    return parts.whyNot?.(choice, connection, { areaId, name: choice.connection }) ?? (await parts.refuses?.({ areaId, releaseDigest }, [choice.model, ...(choice.knownAs === undefined ? [] : [choice.knownAs])])) ?? (await parts.classes?.whyNoModel(areaId, {}, { name: choice.connection, ...(connection.labels && { labels: connection.labels }) })) ?? null
  }

  /** One question, and what became of it. */
  async function once(asks: AsksForPictures, { choice, connection }: Chosen, asked: PicturesAsked, signal: AbortSignal): Promise<PicturesMade> {
    const name = { connection: choice.connection, model: choice.model, version: null }
    const stays = parts.staysAtItsAddress?.(asks.areaId, choice.connection) === true
    const fetch: typeof network.fetch = (input, init) => network.fetch(input, stays ? { ...init, redirect: 'manual' } : init)
    const began = clock.now()
    const counted = { areaId: asks.areaId, connection: choice.connection, kind: connection.kind, model: choice.model, at: began }
    let isCounted = false
    /** It went out, and nobody says here what its vendor makes of it. */
    const unsure = (): void => { if (!isCounted) parts.counts?.({ ...counted, usage: null, costUsd: null, isUnsure: true }) }
    try {
      const { pictures, usage, version } = await askForPictures(choice.connection, connection, choice, { fetch, secrets, google, azure, now: () => clock.now() }, asked, signal)
      const costUsd = sum(pictures.map(() => choice.pictures!.price))
      parts.counts?.({ ...counted, usage, costUsd, pictures: pictures.length })
      isCounted = true
      const marked = pictures.map((bytes) => markPicture(bytes, choice.knownAs ?? choice.model))
      const good = marked.filter((one) => one !== null)
      if (good.length === 0) throw new VectorProblem('bad_answer', `What the model "${choice.model}" of the connection "${choice.connection}" gave is no picture.`)
      return { kind: 'made', pictures: good, model: { ...name, version }, usage, costUsd }
    } catch (error) {
      if (signal.aborted) unsure()
      signal.throwIfAborted()
      if (!(error instanceof VectorProblem)) throw error
      if (error.code === 'refused') return { kind: 'refused', model: name }
      const code = FAILURES[error.code]
      const mayHaveCost = code === 'broken_answer' || clock.now().getTime() - began.getTime() >= AT_WORK_MS
      if (mayHaveCost) unsure()
      return { kind: 'failed', code, message: error.message, isAway: AWAY.has(code), mayHaveCost, retryAfterMs: error.retryAfterMs, model: name }
    }
  }

  /** What a call says about its model, for whoever looks at the area later: an alert and the page Models. */
  async function note({ areaId }: AsksForPictures, { choice: { connection, model } }: Chosen, end: PicturesMade, begun: Date): Promise<void> {
    const [place, at] = [{ connection, model }, clock.now()]
    // a vendor that says no to the words has read them
    if (end.kind === 'made' || end.kind === 'refused') return states.answered(areaId, place, begun)
    if (end.kind !== 'failed') return
    const { code, message, isAway, retryAfterMs } = end
    if (isAway) await states.failed(areaId, place, { reason: code === 'rate_limited' ? 'limit' : 'away', message, begun, at, retryAfterMs, isTry: true })
    else if (code === 'not_allowed' || code === 'model_gone') await states.refused(areaId, place, { reason: code === 'model_gone' ? 'gone' : 'refused', message, begun, at })
  }

  return {
    async of(asks) {
      const chosen = await chosenFor(asks)
      if (!chosen) return null
      const { connection, model, pictures } = chosen.choice
      return { connection, model, usdOfOne: pictures!.price, mostAtOnce: pictures!.mostAtOnce }
    },
    async make(asks, asked, signal) {
      const chosen = await chosenFor(asks)
      const none = parts.isOn(asks.areaId) ? 'No model makes pictures here.' : 'This area does not work with files, and a picture is a file of a case. An operator can switch that on.'
      if (!chosen) return { kind: 'failed', code: 'not_set_up', message: none, isAway: false, mayHaveCost: false, retryAfterMs: null, model: null }
      const { connection, model } = chosen.choice
      for (let count = 0; ; count++) {
        const stop = await stops.covering({ areaId: asks.areaId, connection, model })
        if (stop) return { kind: 'stopped', stopId: stop.stopId }
        const begun = clock.now()
        const end = await once(asks, chosen, asked, signal)
        await note(asks, chosen, end, begun)
        if (end.kind !== 'failed') return end
        if (TOLD.has(end.code)) await tell({ areaId: asks.areaId, code: end.code as 'not_set_up' | 'not_allowed' | 'model_gone', about: { connection, model }, message: end.message })
        const wait = end.retryAfterMs ?? TRIES_AFTER_MS[count]
        if (!end.isAway || end.mayHaveCost || count >= TRIES_AFTER_MS.length || wait === undefined || wait > LONGEST_WAIT_MS) return end
        await pause(clock, wait, signal)
      }
    },
  }
}
