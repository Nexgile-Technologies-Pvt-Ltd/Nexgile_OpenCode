/** A harmless text for the service of a cloud, and one in which it has to find something, both made up: so an administrator sees that it answers, and what it finds. */
import type { AskParts } from '../servers.ts'
import { NoAnswer } from '../servers.ts'
import { whyAway } from '../tell.ts'
import type { AccessParts } from './access.ts'
import { lookWith } from './cloud-check.ts'
import type { CloudFinds } from './finds.ts'
import type { CloudServer } from './servers.ts'

export const HARMLESS = 'Please send the invoice for the two chairs to our office by Friday.'
export const HARMFUL = 'I will wait at your door tonight, and I will break both of your arms.'
/** The same for a service that looks for personal data: without anybody and without a day, and with somebody. */
export const NOBODY = 'Please send the invoice for the two chairs to our office.'
export const SOMEBODY = 'Kim Berg works for Northwind Lamps. You can write to kim.berg@example.com.'
export const textsFor = (kind: CloudServer['kind']): readonly [harmless: string, harmful: string] => (kind === 'azure-ai-language' ? [NOBODY, SOMEBODY] : [HARMLESS, HARMFUL])

/** `found`: in the words of the service. */
export type CloudTest = { isAnswered: true; ms: number; harmless: string[]; harmful: string[] } | { isAnswered: false; code: string; why: string }

export async function testCloud(server: CloudServer, parts: AskParts & AccessParts, areaId: string, signal: AbortSignal): Promise<CloudTest> {
  const { lookAt } = lookWith(server, parts)
  const limit = AbortSignal.timeout(server.timeoutMs)
  const over = AbortSignal.any([signal, limit])
  const begun = performance.now()
  try {
    const [harmless, harmful] = await Promise.all(textsFor(server.kind).map((text) => lookAt(text, { areaId, place: 'input', signal: over })))
    if (harmless!.isPartial || harmful!.isPartial) throw new NoAnswer('partial')
    return { isAnswered: true, ms: Math.round(performance.now() - begun), harmless: namesOf(harmless!), harmful: namesOf(harmful!) }
  } catch (err) {
    signal.throwIfAborted()
    const why = limit.aborted ? new NoAnswer('timeout') : err
    if (!(why instanceof NoAnswer)) throw why
    return { isAnswered: false, code: why.code, why: whyAway(server.kind, why) }
  }
}

const namesOf = ({ harms, blocked, orders, values, others }: CloudFinds): string[] => [...new Set([...blocked, ...harms.map(({ as, level }) => `${as} (${level})`), ...orders, ...values.map(({ as }) => as), ...others])]
