/** What each question of the last test of a model brought (CNX-2): it calls tools, answers in a shape, sends its words while it writes them, reads pictures. */
import type { TextKey } from '../../i18n/index.ts'
import type { Tone } from '../../runs/sentence.ts'
import { Dot } from '../../runs/pages/StateMark.tsx'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { clockIn } from '../../ui/time.ts'
import type { Test } from '../draft.ts'
import { secondsIn } from '../words.ts'

type Line = Omit<Test['lines'][number], 'at'> & { at?: string }
const WORDS: Readonly<Record<Line['question'], { yes: TextKey; no: TextKey; not_tested: TextKey }>> = {
  answers: { yes: 'models.can.answers', no: 'models.can.answers.no', not_tested: 'models.can.answers.open' },
  tool: { yes: 'models.can.tool', no: 'models.can.tool.no', not_tested: 'models.can.tool.open' },
  shape: { yes: 'models.can.shape', no: 'models.can.shape.no', not_tested: 'models.can.shape.open' },
  stream: { yes: 'models.can.stream', no: 'models.can.stream.no', not_tested: 'models.can.stream.open' },
  picture: { yes: 'models.can.picture', no: 'models.can.picture.no', not_tested: 'models.can.picture.open' },
  vectors: { yes: 'models.can.vectors', no: 'models.can.vectors.no', not_tested: 'models.can.vectors.open' },
  pictures: { yes: 'models.can.pictures', no: 'models.can.pictures.no', not_tested: 'models.can.pictures.open' },
  sorts: { yes: 'models.can.sorts', no: 'models.can.sorts.no', not_tested: 'models.can.sorts.open' },
}
/** Without these a model cannot do its work at all; the others are missing only to some agents. */
const NEEDED: readonly Line['question'][] = ['answers', 'tool', 'vectors', 'sorts', 'pictures']
const toneOf = ({ question, state }: Line): Tone => (state === 'yes' ? 'good' : state === 'not_tested' ? 'plain' : NEEDED.includes(question) ? 'bad' : 'waiting')

/** `of`: the id of what says which model it is. */
export function TestLines({ test, timeZone, of }: { test: Test; timeZone: string; of: string }) {
  const { t } = useTexts()
  const good = test.lines.filter(({ state }) => state === 'yes').length
  return (
    <details className="text-label">
      <summary aria-describedby={of} className="cursor-pointer font-medium pointer-coarse:py-2">{t('models.can', { good, count: test.lines.length })}</summary>
      <EachLine lines={test.lines} at={test.at} timeZone={timeZone} />
    </details>
  )
}

/** `at`: when the test was. Left out: its lines are all from now. */
export function EachLine({ lines, at: now, timeZone }: { lines: readonly Line[]; at?: string; timeZone?: string }) {
  const { t, language } = useTexts()
  return (
    <ul className="mt-1 space-y-1">
      {lines.map((line) => {
        const { question, state, message, ms, at } = line
        return (
          <li key={question} className="flex items-baseline gap-2">
            <Dot tone={toneOf(line)} />
            <span className="min-w-0 wrap-anywhere">
              {t(WORDS[question][state])}
              {state === 'yes' && ms !== null && <span className="text-secondary">, {secondsIn(language, ms)}</span>}
              {/* what this test could not find out is from the one before */}
              {at !== undefined && now !== undefined && at !== now && <span className="text-secondary"> ({clockIn(language, Date.parse(at), timeZone)})</span>}
              {message !== null && (
                <>
                  {'. '}
                  <span lang="en" className="text-secondary">
                    {visible(message)}
                  </span>
                </>
              )}
            </span>
          </li>
        )
      })}
    </ul>
  )
}
