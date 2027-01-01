/**
 * The classes of information of the areas, such as PROTECTED (GRD-3, #2181, docs/agents/classes-of-information.md): the desk that every way out of a case asks, and the
 * work in the background that looks for a class in the documents from before there was a rule, and sees to what a case has left elsewhere before it had one. An area that has the part `organization_rules` switched off has no class.
 */
import { restrictedClasses } from '@nexgile/agent-spec/classes'
import { ClassDesk, type ClassDeskOptions } from '@nexgile/agent-runtime/classes'
import { pause } from '@nexgile/agent-runtime/clock'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { Store } from '@nexgile/agent-runtime/store'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { hasFeature } from './features.ts'
import { errorWords, type Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

/** So long a document waits at most until somebody looks at it, and until then nobody sees it who may not see everything. What a knowledge base has read rings the bell. */
const LOOK_EVERY_MS = 30_000
/** So many documents one transaction looks at. */
const AT_ONCE = 20

interface Base {
  settings: Settings
  areaSettings: AreaSettingsNow
  store: Store
  clock: Clock
  log: Log
}

/** The connections of the models that can answer for a role: its own, those that step in for it, and for the role of the agents the reserve of the area. */
const modelsFor = (areaSettings: AreaSettingsNow): NonNullable<ClassDeskOptions['modelsFor']> => async (area, role, runId) => {
  const choices = runId === null ? areaSettings.of(area, 'models') : await areaSettings.ofRun(area, runId, 'models')
  const connections = areaSettings.of(area, 'modelConnections')
  if (!Object.hasOwn(choices, role)) return []
  const { connection, next } = choices[role]!
  const others = next?.map((one) => one.connection) ?? (role === 'main' && Object.hasOwn(choices, 'reserve') ? [choices['reserve']!.connection] : [])
  return [...new Set([connection, ...others])].flatMap((name) => (Object.hasOwn(connections, name) ? [{ name, labels: connections[name]!.labels }] : []))
}

export function createClasses({ settings, areaSettings, store, clock, log }: Base): { classes: ClassDesk; /** There are new documents. */ ring(): void; part: Part } {
  const classes = new ClassDesk({
    store, clock, keys: settings.encryptionKeys, modelsFor: modelsFor(areaSettings),
    rulesOf: (area) => (hasFeature(settings, area, 'organization_rules') ? areaSettings.of(area, 'content').classes : []),
  })
  const over = new AbortController()
  let working: Promise<unknown> = Promise.resolve()
  let bell = Promise.withResolvers<void>()

  /** For which classes everything has been looked at, by area. A new rule can make something follow from a class that a document has long had. */
  const whole = new Map<string, string>()
  const round = async (): Promise<void> => {
    for (const { id: area } of settings.areas) {
      const restricted = restrictedClasses(classes.rulesOf(area)).join(' ')
      if (restricted === '') continue
      const isWhole = whole.get(area) !== restricted
      await classes.followCases(area)
      let looked = 0
      for (let more = AT_ONCE; more === AT_ONCE && !over.signal.aborted; looked += more) more = await classes.lookAtDocuments(area, { isWhole, limit: AT_ONCE })
      if (over.signal.aborted) return
      whole.set(area, restricted)
      if (looked > 0) log.info('documents_classed', { area, documents: looked })
    }
  }
  return {
    classes,
    ring: () => bell.resolve(),
    part: {
      name: 'classes',
      async start() {
        working = (async () => {
          while (!over.signal.aborted) {
            await round().catch((error: unknown) => over.signal.aborted || log.error('documents_not_classed', errorWords(error)))
            bell = Promise.withResolvers<void>()
            const rung = new AbortController()
            await Promise.race([bell.promise, pause(clock, LOOK_EVERY_MS, AbortSignal.any([over.signal, rung.signal])).catch(() => {})])
            rung.abort()
          }
        })()
      },
      async stop() {
        over.abort()
        await working
      },
    },
  }
}
