/** The made-up Teams, where a function that waits moves the clock of the test, and what stands there. */
import { APPS } from '@nexgile/agent-connectors/all'
import { type AskHow, type FunctionParts, FUNCTIONS, SHOWS } from '@nexgile/agent-connectors/run'
import { expect } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import type { AppConnectorOptions } from '../../index.ts'
import { APP, microsoftWorld } from './microsoft-world.ts'

export const TEAM = 'c6e7989c-2d6f-4d2e-a985-3bd60cf5c6dc'
/** Channels of the team Finance: Olivia and Adam own it, Eddie, Mia and Victor are in it. */
export const INVOICES_CHANNEL = `${TEAM}/19:13664a5ec421ad998934cd49d17c0529@thread.tacv2`
/** A message as the command `talks` takes it. */
export type Talk = JsonObject
/** On the day before, at this time. */
export const at = (time: string): string => `2027-03-21T${time}${time.length === 5 ? ':00' : ''}Z`
/** The number of a message that was written then. */
export const idAt = (time: string, more = 0): string => String(Date.parse(at(time)) + more)

export function teamsWorld() {
  const clock: { by: (ms: number) => void; now: () => Date } = { by: () => {}, now: () => new Date(0) }
  /** What the gate of the system does by the clock of the machine (`Spaced`), by the clock of the test. */
  const nextOf = new Map<string, number>()
  const inTurn = ({ of, ms }: NonNullable<AskHow['spaced']>): void => {
    const left = (nextOf.get(of) ?? 0) - clock.now().getTime()
    if (left > 0) clock.by(left)
    nextOf.set(of, clock.now().getTime() + ms)
  }
  const quick = <Of extends Readonly<Record<string, (parts: never) => unknown>>>(all: Of): Of =>
    Object.fromEntries(Object.entries(all).map(([name, work]) => [name, (parts: Pick<FunctionParts, 'ask'>) => work({
      ...parts,
      wait: async (ms: number) => clock.by(ms),
      ask: async (request: Parameters<FunctionParts['ask']>[0], values?: JsonObject, { spaced, ...how }: AskHow = {}) => {
        if (spaced) inTurn(spaced)
        return parts.ask(request, values, how)
      },
    } as never)])) as unknown as Of
  const w = microsoftWorld(APPS[APP]!, { functions: { ...FUNCTIONS, [APP]: quick(FUNCTIONS[APP]!) }, shows: { ...SHOWS, [APP]: quick(SHOWS[APP]!) } } as Pick<AppConnectorOptions, 'functions'>)
  ;[clock.by, clock.now] = [w.later, w.now]
  const ask = w.ask
  // nobody asks a second time within the second that Teams wants between two requests of a kind
  w.ask = (...all) => {
    w.later(2_000)
    return ask(...all)
  }
  const { broken } = w
  w.broken = (action, setUp, check) => broken(action, setUp, check, 20_000)
  const places = (): any[] => (w.apps.state('teams') as any).conversations
  const talk = async (place: string, ...messages: Talk[]) => {
    w.later(2_000)
    return w.tell('talks', { in: place, messages })
  }
  return Object.assign(w, {
    places, talk,
    /** What stands in a channel or a chat, with who wrote it. */
    said: (place: string): any[] => places().find(({ id }) => id === (place.split('/')[1] ?? place))?.messages ?? [],
    chatNamed: (name: string): string => places().find((one) => one.name === name).id,
    /** Refused, with these words, and nothing was changed. */
    async refused(action: string, input: JsonObject, words: string | RegExp, code = 'bad_input') {
      const asked = w.asked.length
      const outcome = await w.ask(action, input)
      expect({ action, ...outcome }).toMatchObject({ action, code })
      expect((outcome as { message: string }).message).toMatch(words)
      expect(w.asked.slice(asked).filter((one) => !one.startsWith('GET'))).toEqual([])
    },
    /** What somebody sees who has to say yes first. */
    async shown(action: string, input: JsonObject): Promise<any> {
      const { call } = w.callOf(action, input)
      w.later(2_000)
      return ((await w.connector.shows!(call)) as any).output
    },
    /** With the yes of a person to what is there now. */
    async agreed(action: string, input: JsonObject): Promise<any> {
      const agreed = await this.shown(action, input)
      return (await w.done(action, input, { agreed } as never)).output
    },
  })
}
