/** Everything that was done on a workbench (TOL-4), the newest first. What a command printed, reached and loaded comes when somebody opens its line. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { LookFor } from '@nexgile/ui/look-for'
import { type ReactNode, useEffect, useId, useState } from 'react'
import { usePageSearch } from '@nexgile/ui/page-search'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { useIsLong } from '../../ui/ListForm.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Said } from '../../ui/Voice.tsx'
import { Written } from '../../ui/Written.tsx'
import { lengthIn } from '../lengths.ts'
import type { Tone } from '../sentence.ts'
import type { Times } from '../times.ts'
import { runLinePath } from '../ways.ts'
import { hasWords, saysMore, type Workbench, type WorkbenchAct } from '../workbench.ts'
import { LongList } from './LongList.tsx'
import { Dot } from './StateMark.tsx'
import type { Done } from './WorkbenchView.tsx'

/** `of`: the id of the title of its step, because a run can have several workbenches. */
interface Named { of: string }
interface Place { area: string; run: string; files: Workbench['files']; times: Times }

/** From so many on, there is a field to find one of them. */
const MANY = 12

export function DoneOnIt({ of, known, failure, isAsked, earlier, ...place }: Named & Place & Done) {
  const { t } = useTexts()
  const id = useId()
  const [looked, setLooked] = useState('')
  const words = lookedFor(looked.trim())
  const isLong = useIsLong((known?.acts.length ?? 0) > MANY)
  const hasEarlier = known?.hasMore === true
  // what is looked for can stand in one that is not here yet
  useEffect(() => {
    if (words !== '' && hasEarlier && !isAsked && !failure) earlier()
  }, [words === '', hasEarlier, isAsked, failure])
  if (known === null || known.acts.length === 0) return failure && <div className="mt-6"><Notice kind="bad">{t('workbenches.acts.failed')}</Notice></div>
  const shown = words === '' ? known.acts : known.acts.filter((act) => hasWords(act, words, act.does === 'run' || act.does === 'start' ? '' : t(`workbenches.act.${act.does}`, { on: visible(act.on ?? '') })))
  return (
    <section aria-labelledby={`${id} ${of}`} className="mt-6 max-w-4xl">
      <h3 id={id} className="mb-2 text-label-lg font-semibold">{t('workbenches.acts')}</h3>
      {isLong && (
        <label className="mb-2 block text-label">
          <span className="mb-1 block text-secondary">{t('workbenches.acts.find')}</span>
          <LookFor value={looked} maxLength={200} autoComplete="off" onLook={setLooked} className={FIELD} />
        </label>
      )}
      <Said className="mb-2 text-label text-secondary empty:hidden">{words !== '' && t(hasEarlier ? 'workbenches.acts.looks' : 'workbenches.acts.found', { count: shown.length })}</Said>
      <LongList items={shown} keyOf={({ number }) => number} isWhole className="divide-y divide-subtle rounded-xl border bg-paper">
        {(act) => <Act act={act} {...place} />}
      </LongList>
      {failure && <div role="alert" className="mt-3"><Notice kind="bad">{t('workbenches.acts.failed')}</Notice></div>}
      {known.hasMore && words === '' && <Button aria-disabled={isAsked} onClick={earlier} className="mt-3">{t('workbenches.acts.earlier')}</Button>}
    </section>
  )
}

const TONES: Record<WorkbenchAct['end'], Tone> = { done: 'good', failed: 'plain', runs: 'plain', stopped: 'plain', refused: 'bad', gone: 'bad', asks: 'waiting' }

function Act({ act: { number, act, at, by, does, on, end, code, says: said, output, reached, refused, packages, files: handed, approval, ms, isLeftOut }, area, run, files, times }: Place & { act: WorkbenchAct }) {
  const { t, language } = useTexts()
  const [isShown, setShown] = useState(false)
  // the browser opens a fold by itself when its search finds something in it
  const isSearched = usePageSearch()
  const isCommand = does === 'run' || does === 'start'
  const says = saysMore({ says: said })
  const fact = (name: string, value: ReactNode): ReactNode => <p className="wrap-anywhere"><span className="text-secondary">{name}</span> {value}</p>
  const theirs = files.filter(({ id }) => handed.includes(id))
  return (
    <li>
      <details onToggle={({ currentTarget }) => setShown(currentTarget.open)} data-act={act}>
        <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-label hover:bg-fill-hover">
          <Dot tone={TONES[end]} />
          <span className="text-secondary tabular-nums">{act}</span>
          <span id={`act-${number}`} className="line-clamp-2 min-w-0 flex-1 basis-48 wrap-anywhere">
            {isCommand ? <code className="font-mono text-mono-ui">{visible(on ?? '')}</code> : t(`workbenches.act.${does}`, { on: visible(on ?? '') })}
          </span>
          {by !== null && <span>{t('workbenches.by', { who: visible(by.name ?? t('inbox.somebody')) })}</span>}
          {end !== 'done' && <span className="text-secondary">{end === 'failed' && code !== null ? t('workbenches.end.code', { code }) : t(`workbenches.end.${end}`)}</span>}
          <time dateTime={at} className="text-secondary tabular-nums">{times.time(at)}</time>
        </summary>
        {(isShown || isSearched) && (
          <div className="space-y-2 border-t border-subtle bg-sunken px-4 py-3 text-label">
            {isCommand && on && on.length > 80 && <Written title={t('runs.fact.command')} text={on} role="group" />}
            {says && <p className="break-words">{visible(says)}</p>}
            {refused.map(({ what, why }, nth) => <p key={nth} className="wrap-anywhere">{t('workbenches.refused', { what: visible(what) })}. {visible(why)}</p>)}
            {reached.length > 0 && fact(t('workbenches.reached'), reached.map(visible).join(', '))}
            {packages.length > 0 && fact(t('workbenches.packages.loaded'), packages.map(({ name, version, because }) => `${visible(name)} ${visible(version)} (${t(`workbenches.because.${because}`)})`).join(', '))}
            {theirs.length > 0 && fact(t('runs.fact.files'), theirs.map(({ id, name }, nth) => <span key={id}>{nth > 0 && ', '}<Link to={areaPath(area, 'runs', run, 'files', id)} className="underline underline-offset-2">{visible(name)}</Link></span>))}
            {output && <div className="[&_pre]:bg-paper"><p className="text-secondary">{t('workbenches.output')}</p><Written title={t('workbenches.output')} text={output} role="group" /></div>}
            <p className="flex flex-wrap gap-x-4 text-secondary">
              <span>{t('workbenches.took', { time: lengthIn(language, ms) })}</span>
              {approval !== null && <Link to={areaPath(area, 'inbox', approval)} aria-describedby={`act-${number}`} className="underline underline-offset-2">{t('workbenches.asks.look')}</Link>}
              {(output !== null || isLeftOut) && <Link to={runLinePath(area, run, number, 'events')} aria-describedby={`act-${number}`} className="underline underline-offset-2">{t('workbenches.output.record')}</Link>}
            </p>
          </div>
        )}
      </details>
    </li>
  )
}
