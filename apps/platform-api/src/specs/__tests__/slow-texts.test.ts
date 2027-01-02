/**
 * No document makes a reader of Specs slow: the server reads them for everybody in one thread, and a document has lines of half a million
 * signs. What looks over a run of signs again from each of them takes a second for such a line, or many minutes. `packages/spec-model` tries
 * all of its readers that way (`slow-texts.test.ts` there, which says what to write instead); here are those of the server that were slow once.
 */
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { parseSpecMarkdown } from '@nexgile/spec-editor'
import { suggestedPage } from '../agent-chat/page-depth.ts'
import { isTaskScheduler, taskSchedulerRoot } from '../config-tables/jobs-scheduler.ts'
import { rewriteMovedLinks } from '../design-docs/moved-links.ts'
import { designFactsOf } from '../design-map/facts.ts'
import { numberAt } from '../flags/of-feature.ts'
import { firstLine } from '../home-waits/words.ts'
import { timesIn } from '../outside-actions/storage.ts'
import { wordsOf } from '../past-work/sources.ts'
import { withoutLostLinks } from '../recovery/page-links.ts'
import { applyEdits } from '../skill-learning/rules.ts'
import { wordsOfDrawing } from '../value-changes/find.ts'

setDefaultTimeout(60_000)

/** The time of the fastest of some calls: another program on the machine does not count. */
function msOf(call: () => unknown, times: number): number {
  let best = Infinity
  for (let i = 0; i < times; i++) {
    const from = performance.now()
    call()
    best = Math.min(best, performance.now() - from)
  }
  return best
}

const READERS: Record<string, (text: string) => unknown> = {
  'the text of the editor': (t) => parseSpecMarkdown(t, 'feature'),
  'the links of a page that an agent wrote': (t) => withoutLostLinks(`/acme/specs/shop/ ${t}`, '/acme/specs/shop', () => true),
  'a part of a page that a suggestion replaces': (t) => suggestedPage('a', 'feature', t),
  'links to files that moved': (t) => rewriteMovedLinks(t, 'design', 'docs/design.md', new Map([['docs/a.md', 'docs/b.md']])),
  'what a design says of its parts': (t) => designFactsOf(`# A\n\n## Dependencies\n\n## a${t}x\n\n- ${t}x\n`),
  'the requirement above a flag': (t) => numberAt(`### a${t}\n\nwords that wait`, 'words that wait'),
  'a page of another system': (t) => timesIn(`<p>${t}</p>`, 'words'),
  'a page of another system that is cut off': (t) => timesIn(t, 'words'),
  'the words of a drawing': (t) => wordsOfDrawing(t),
  'an export of planned tasks': (t) => isTaskScheduler(t) && taskSchedulerRoot(`<Tasks>${t}`, () => undefined),
  'a skill with an addition': (t) => applyEdits(`${t}x`, [{ find: '', put: 'a' }]),
  'a comment as one line': (t) => firstLine(t, 200),
  'the words of a commit': (t) => wordsOf(t, [], null),
}
const PATTERNS = [' ', '\n', ' \n', 'a\n', '- a\n', '[', '\\[', '[a](', '[a](/acme/specs/shop/features/x', '<', '<!--', '<style>', '<b ', '<?xml ', '<!--\\', '*a ', '_a ', '#', ' #', 'AC-', '```\n', '(#1', '| a ', 'a']

describe('a reader of the server takes twice as long for twice the text, not four times', () => {
  for (const [name, read] of Object.entries(READERS))
    test(name, () => {
      const slow: string[] = []
      for (const pattern of PATTERNS) {
        const call = (length: number) => () => {
          try {
            return read(pattern.repeat(Math.ceil(length / pattern.length)))
          } catch {
            return null // it says that this text is wrong
          }
        }
        // one that looks at everything from each sign would take minutes with the longest
        if (msOf(call(1_500), 1) > 150 && msOf(call(1_500), 2) > 150) slow.push(`1,500 signs of ${JSON.stringify(pattern)}`)
        else if (msOf(call(8_000), 1) >= 1.5 && msOf(call(32_000), 1) >= 40) {
          // four times the text: 4 times the time, 16 times where each sign looks at all others
          const [one, four] = [msOf(call(8_000), 5), msOf(call(32_000), 3)]
          if (four >= 40 && four > one * 9) slow.push(`${JSON.stringify(pattern)}: ${Math.round(four)} ms for 32,000 signs, ${one.toFixed(1)} ms for 8,000`)
        }
      }
      expect(slow).toEqual([])
    })
})
