/**
 * The example "incoming-letters" (FLW-6) for the browser tests, in areas of its own (`letters-world.ts`). Its models do what the letter says, so that a test
 * needs no script: "93 % order" is how sure one is, and "drafts 3 4 3 5" is how good the answers to this letter become, one after the other.
 */
import type { Program } from '../program.ts'
import { HelpdeskWorld } from './helpdesk.ts'
import { lettersFiles, lettersIn, lettersModel, lettersModels, lettersWorld } from './letters-world.ts'

/** In `scored-long` a list can have a thousand entries. */
export const SCORED_AREAS = ['scored-one', 'scored-two', 'scored-long']

function files(area: string): Map<string, Uint8Array> {
  const found = lettersFiles()
  if (area !== 'scored-long') return found
  const path = 'workflows/letter.yaml'
  const longer = new TextDecoder().decode(found.get(path)).replace('maxItems: 100', 'maxItems: 1000').replace('    max: 100\n', '    max: 1000\n').replace('amount: "0.10"', 'amount: "5.00"')
  return found.set(path, new TextEncoder().encode(longer))
}

export class ScoredLettersDesk {
  private readonly areas = new Set<string>()
  private readonly made = new Map<string, number>()
  readonly world: HelpdeskWorld = lettersWorld()

  constructor() {
    this.world.script = lettersModel((given) => {
      const [letter = '', worth = '5'] = /[^\n]*drafts ([\d ]+)[^\n]*/.exec(given) ?? []
      const all = worth.trim().split(' ')
      const nth = this.made.get(letter) ?? 0
      this.made.set(letter, nth + 1)
      return `Draft ${nth + 1}, worth ${all[Math.min(nth, all.length - 1)]} of 5`
    })
  }

  /** What stands in the settings about the models of such an area. */
  readonly models = lettersModels('scored-letters')
  get connection(): string {
    return `    scored-letters: { kind: openai-compatible, address: '${this.world.origin}/v1', key: none }\n`
  }

  /** Installs it in an area, once. */
  async openIn(program: Program, area: string): Promise<void> {
    if (this.areas.has(area)) return
    this.areas.add(area)
    await lettersIn(program, { files: files(area) }, area)
  }
}
