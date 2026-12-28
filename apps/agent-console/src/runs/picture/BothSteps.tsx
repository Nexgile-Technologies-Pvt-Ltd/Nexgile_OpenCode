/** Every step of two runs in a table: how it went here and there, and what is different. It says what the pictures show, for the keyboard and for a voice. */
import { around } from '@nexgile/agent-picture'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { lengthIn } from '../lengths.ts'
import { LongRows } from '../pages/LongRows.tsx'
import { Dot } from '../pages/StateMark.tsx'
import { indentOf } from '../pages/StepsView.tsx'
import type { Tone } from '../sentence.ts'
import type { BothProps } from './BothPictures.tsx'
import { roundsOn } from './compare.ts'
import { differencesInWords } from './compare-words.ts'
import type { StepState } from '@nexgile/agent-picture/page'
import { lineOf, stateWord } from './words.ts'

const TONES: Readonly<Record<StepState, Tone>> = { open: 'waiting', waiting: 'waiting', done: 'good', failed: 'bad', skipped: 'plain', canceled: 'plain', back: 'plain', taken: 'good', not_reached: 'plain' }
const CELL = 'px-3 py-2 align-top break-words'

export function BothSteps({ sides, comparison, compared, open, rounds, onStep }: BothProps) {
  const { t, language } = useTexts()
  const chosen = [roundsOn(sides[0], rounds), roundsOn(sides[1], rounds)]
  return (
    <div className="min-w-0 overflow-x-auto rounded-lg border bg-paper" tabIndex={0} role="region" aria-label={t('picture.compare.steps')} data-both-steps="">
      <table className="w-full min-w-xl table-fixed text-left text-label">
        <thead className="border-b">
          <tr>
            {[t('runs.steps.step'), ...compared.names.map(visible), t('picture.compare.difference')].map((name, index) => (
              <th key={index} scope="col" className={`${CELL} font-semibold`}>
                <bdi>{name}</bdi>
              </th>
            ))}
          </tr>
        </thead>
        <LongRows items={comparison.steps} columns={4}>
          {(step) => {
            const side = step.steps[0] ? 0 : 1
            const depth = around(sides[side].picture, step.steps[side]!.key).length
            return (
              <tr key={step.id} className={`border-b border-subtle last:border-0 ${step.id === open ? 'bg-accent-tint' : ''}`}>
                <th scope="row" className={`${CELL} font-normal`}>
                  <div className={indentOf(depth)}>
                    {depth > 0 && <span className="sr-only">{t('runs.steps.inside', { depth })} </span>}
                    <button type="button" aria-pressed={step.id === open} onClick={() => onStep(step.id)} className="min-h-6 text-start font-medium break-words underline underline-offset-2 pointer-coarse:min-h-11">
                      <bdi>{visible(step.title)}</bdi>
                    </button>
                  </div>
                </th>
                {([0, 1] as const).map((index) => {
                  const own = step.steps[index]
                  const { words, on } = sides[index]
                  if (!own) return <td key={index} className={`${CELL} text-secondary`}>{t('picture.compare.notThere')}</td>
                  const standing = on.standing(own, chosen[index])
                  const [state, line] = [stateWord(t, standing.state), visible(lineOf(words, on, own, standing))]
                  return (
                    <td key={index} className={CELL}>
                      <span className="flex flex-wrap items-center gap-x-2">
                        <Dot tone={TONES[standing.state]} />
                        <span>{state}</span>
                        {standing.tookMs !== null && <span className={`tabular-nums ${index === (comparison.time && comparison.time.ms > 0 ? 0 : 1) && step === comparison.time?.step && Math.abs(comparison.time.ms) >= 1000 ? 'font-bold text-destructive' : 'text-secondary'}`}>{lengthIn(language, standing.tookMs)}</span>}
                      </span>
                      {line !== state && <span className="line-clamp-2 text-secondary">{line}</span>}
                    </td>
                  )
                })}
                <td className={CELL}>{visible(differencesInWords(compared, step))}</td>
              </tr>
            )
          }}
        </LongRows>
      </table>
    </div>
  )
}
