/** Parts of a step on the picture that stand beside one run and beside two. In a file of their own, so that two runs beside each other do not load the story of one. */
import type { ChosenRounds, PictureStep, RunOnPicture } from '@nexgile/agent-picture'
import { useId, useMemo } from 'react'
import type { Known } from '../../state/answers.ts'
import { useConnection, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { lengthIn } from '../lengths.ts'
import type { RunTime } from './run-times.ts'
import { nameOf, stateWord } from './words.ts'

/** Which round of a loop is shown. With 500 of them it is one field, and two buttons to the round beside it. */
export function RoundChooser({ loop, on, chosen, onRounds }: { loop: PictureStep; on: RunOnPicture<RunTime>; chosen: ChosenRounds; onRounds(chosen: ChosenRounds): void }) {
  const { t, language } = useTexts()
  const rounds = useMemo(() => on.rounds(loop, chosen), [on, loop, chosen])
  const id = useId()
  if (rounds.length === 0) return null
  const round = chosen.get(loop.key)
  const choose = (next: number | undefined): void => {
    const all = new Map(chosen)
    if (next === undefined) all.delete(loop.key)
    else all.set(loop.key, next)
    onRounds(all)
  }
  const at = rounds.findIndex(({ number }) => number === round)
  const failed = rounds.find(({ state }) => state === 'failed')
  const beside = (by: 1 | -1) => rounds[round === undefined ? (by === 1 ? 0 : rounds.length) : at + by]
  const go = (by: 1 | -1, label: string, sign: string) => {
    const to = beside(by)
    return (
      <Button aria-label={label} title={label} disabled={!to} onClick={() => choose(to!.number)} className="px-3">
        {sign}
      </Button>
    )
  }
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-label" data-rounds={loop.id}>
      <label htmlFor={id} className="w-full text-secondary">
        {t('picture.round.of', { step: nameOf(t, loop) })}
      </label>
      <select id={id} value={round ?? ''} onChange={(event) => choose(event.currentTarget.value === '' ? undefined : Number(event.currentTarget.value))} className="min-h-9 min-w-0 flex-1 rounded-lg border border-control bg-paper px-2 text-label-sm pointer-coarse:min-h-11">
        <option value="">{t('picture.round.all', { count: rounds.length })}</option>
        {rounds.map(({ number, state, tookMs }) => (
          <option key={number} value={number}>
            {[t('picture.round.one', { number }), stateWord(t, state), ...(tookMs === null ? [] : [lengthIn(language, tookMs)])].join(' · ')}
          </option>
        ))}
      </select>
      {go(-1, t('picture.round.before'), '‹')}
      {go(1, t('picture.round.after'), '›')}
      {failed && failed.number !== round && <Button onClick={() => choose(failed.number)}>{t('picture.round.failed', { number: failed.number })}</Button>}
    </div>
  )
}

/** The page says already that the Runtime does not answer. This part has nothing to show until then, and a heading without a word looks like nothing went in. */
export function ComesLater({ known: { data, error } }: { known: Known<unknown> }) {
  const { t } = useTexts()
  const { awaySince } = useConnection()
  return awaySince !== null && data === undefined && error === null && <p className="text-label text-secondary italic">{t('picture.in.later')}</p>
}
