/** Several knowledge bases that are searched as one (KNW-8), on the area of `world.ts`: with the choice by their meaning, and each search as slow as a test wants it. */
import { DocumentSearch, QuestionVectors, type SearchQuestion } from '../../search/index.ts'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { Clock } from '../../contracts/index.ts'
import type { Store } from '../../store/index.ts'
import type { madeUpModels } from '../../testing/index.ts'
import type { GroupMeasurerParts } from '../group/measurer.ts'
import type { RightsThere } from '../there.ts'
import { BaseChooser, CardVectors, GroupDesk, GroupMeasurements, GroupMeasurer, type GroupParts, GroupSearching } from '../index.ts'

export interface AsOneOptions {
  store: Store
  clock: Clock
  models: ReturnType<typeof madeUpModels>
  there?: RightsThere
  search?: Pick<DocumentSearch, 'ask'>
  packages?: () => ReadonlyArray<Pick<AgentPackage, 'manifest' | 'connections'>>
  /** So long a question waits for what the bases say about themselves. */
  cardsWithinMs?: number
}

export function asOneIn({ store, clock, models, there, search, packages = () => [], cardsWithinMs }: AsOneOptions) {
  const seen = { store, clock, models, forVendor: async <T,>(_area: string, text: T) => text }
  const questions = new QuestionVectors(seen)
  const words = new DocumentSearch({ ...seen, questions })
  /** Before a base is searched. */
  const before = new Map<string, (question: SearchQuestion) => Promise<void> | void>()
  /** The bases in which somebody has searched, one after the other. */
  const searched: string[] = []
  const chooser = new BaseChooser({ modelOf: () => models.now, questions, cards: new CardVectors({ ...seen, ...(cardsWithinMs !== undefined && { withinMs: cardsWithinMs }) }) })
  /** The questions for which somebody has asked which bases fit. */
  const chosen: string[] = []
  const group: Omit<GroupParts, 'clock'> = {
    search: {
      async ask(question) {
        const base = question.shelf.owner
        searched.push(base)
        await before.get(base)?.(question)
        return (search ?? words).ask(question)
      },
    },
    chooser: {
      choose(asked) {
        chosen.push(asked.question)
        return chooser.choose(asked)
      },
    },
    again: null, slowerByMs: 100,
  }
  const lines: Array<[event: string, details: Record<string, string | number>]> = []
  const log = { info: (event: string, details: Record<string, string | number>) => void lines.push([event, details]), warn: (event: string, details: Record<string, string | number>) => void lines.push([event, details]) }
  let rung = 0
  return {
    before, searched, chosen, lines, rung: () => rung,
    desk: new GroupDesk({ store, clock, packagesOf: async () => packages(), modelsOf: () => ({ meaning: models.now !== null, model: false }) }),
    searching: new GroupSearching({ store, clock, group, ...(there && { there }) }),
    measurements: new GroupMeasurements({ store, clock, ring: () => void rung++ }),
    measurer: (more: Partial<GroupMeasurerParts> = {}) => new GroupMeasurer({ store, clock, group, log, isStopped: async () => false, ...more }),
  }
}
