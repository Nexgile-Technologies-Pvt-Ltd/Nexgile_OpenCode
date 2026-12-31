/** The last runs of the same workflow, or those that a search finds, to put one of them beside the run that is open. */
import { useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { lengthIn } from '../lengths.ts'
import { nameOfRun } from '../name.ts'
import { StateMark } from '../pages/StateMark.tsx'
import type { Times } from '../times.ts'

const MOST = 20

export interface BesideRunsProps {
  area: string
  run: Answer<'runs.get'>
  times: Times
}

export function BesideRuns({ area, run, times }: BesideRunsProps) {
  const { t, language } = useTexts()
  const [search, setSearch] = useState('')
  const known = useAnswer('runs.list', { params: { area }, query: { package: run.package, workflow: run.workflow, limit: MOST + 1, with: 'facts', ...(search !== '' && { search }) } })
  const runs = (known.data?.runs ?? []).filter(({ id }) => id !== run.id).slice(0, MOST)
  return (
    <section aria-label={t('picture.beside.title')} className="max-h-64 shrink-0 overflow-y-auto border-b bg-paper px-3 py-2 text-label">
      <form
        role="search" className="mb-1 flex max-w-md items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          setSearch(String(new FormData(event.currentTarget).get('search')).trim())
        }}
      >
        <input name="search" type="search" maxLength={200} aria-label={t('runs.list.search')} placeholder={t('runs.list.search')} className={FIELD} />
        <Button type="submit" className="shrink-0">
          {t('runs.list.find')}
        </Button>
      </form>
      <KnownPart known={known} isSecond>
        {runs.length === 0 ? (
          <p>{t(search === '' ? 'picture.beside.none' : 'runs.list.nothing')}</p>
        ) : (
          <>
            <p className="text-secondary">{t(search === '' ? 'picture.beside.more' : 'picture.beside.found')}</p>
            <ul className="divide-y divide-subtle">
              {runs.map((one) => (
                <li key={one.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-1.5">
                  <Link to={areaPath(area, 'runs', 'compare', run.id, one.id)} className="inline-flex min-h-8 min-w-0 items-center font-medium break-words underline underline-offset-2 pointer-coarse:min-h-11">
                    <bdi>{visible(nameOfRun(one))}</bdi>
                  </Link>
                  <StateMark state={one.state} />
                  <span className="text-secondary tabular-nums">
                    {times.moment(one.createdAt)}
                    {one.facts?.tookMs != null && ` · ${lengthIn(language, one.facts.tookMs)}`}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </KnownPart>
    </section>
  )
}
