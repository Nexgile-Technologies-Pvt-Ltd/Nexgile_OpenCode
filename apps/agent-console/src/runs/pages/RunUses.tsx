/** Which tools and which models the runs of a filter have used: how often, how long, with how many errors and at what cost. */
import { useState } from 'react'
import { dollarsIn } from '../../agents/words.ts'
import type { Answer } from '../../api/client.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { type Filter, queryOf, withFields, withPart } from '../filter.ts'
import { lengthIn } from '../find-words.ts'

type Use = Answer<'runs.uses'>['uses'][number]

const EVERY_MS = 60_000
const FIRST_ROWS = 20
const CELL = 'px-3 py-2 text-end'

export interface RunUsesProps {
  area: string
  filter: Filter
  pathOf(filter: Filter): string
}

export function RunUses({ area, filter, pathOf }: RunUsesProps) {
  const { t, language } = useTexts()
  const known = useAnswer('runs.uses', { params: { area }, query: queryOf(filter) }, { every: EVERY_MS })
  const [isAll, setAll] = useState(false)
  const uses = known.data?.uses ?? []
  const shown = isAll ? uses : uses.slice(0, FIRST_ROWS)
  const pathTo = ({ kind, package: name, name: use }: Use): string => pathOf(kind === 'model' ? withFields(filter, { model: use }) : withPart(filter, 'tool', { package: name, id: use }))
  const nameOf = ({ kind, name, title }: Use): string => (name === '' ? t(kind === 'model' ? 'runs.find.uses.noModel' : 'runs.find.uses.noTool') : kind === 'model' ? visible(name.slice(name.indexOf('/') + 1)) : visible(title ?? name))
  return (
    <div className="text-label">
      <KnownPart known={known} isSecond>
        {uses.length === 0 ? (
          <p className="text-secondary">{t('runs.find.uses.none')}</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border bg-paper" tabIndex={0} role="region" aria-label={t('runs.find.uses')}>
            <table className="w-full min-w-2xl border-collapse tabular-nums">
              <thead className="text-secondary">
                <tr>
                  <th scope="col" className="px-3 py-2 text-start font-normal">
                    {t('runs.find.uses.name')}
                  </th>
                  {(['runs', 'times', 'each', 'all', 'errors', 'refused', 'cost'] as const).map((name) => (
                    <th key={name} scope="col" className={`${CELL} font-normal`}>
                      {t(`runs.find.uses.${name}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-subtle border-t border-subtle">
                {shown.map((use) => (
                  <tr key={`${use.kind} ${use.package} ${use.name}`}>
                    <th scope="row" className="px-3 py-2 text-start font-normal">
                      {use.name === '' ? (
                        nameOf(use)
                      ) : (
                        <Link to={pathTo(use)} className="font-medium break-words underline underline-offset-2">
                          {nameOf(use)}
                        </Link>
                      )}
                      <span className="text-secondary">
                        {' '}
                        · {t(`runs.find.uses.${use.kind}`)}
                        {use.kind === 'model' ? use.name !== '' && ` · ${visible(use.name.slice(0, use.name.indexOf('/')))}` : ` · ${visible(use.package)}`}
                      </span>
                    </th>
                    <td className={CELL}>{use.runs.toLocaleString(language)}</td>
                    <td className={CELL}>{use.times.toLocaleString(language)}</td>
                    <td className={CELL}>{use.times === 0 ? '–' : lengthIn(language, use.tookMs / use.times)}</td>
                    <td className={CELL}>{lengthIn(language, use.tookMs)}</td>
                    <td className={`${CELL} ${use.errors > 0 ? 'font-medium text-destructive' : ''}`}>{use.errors.toLocaleString(language)}</td>
                    <td className={CELL}>{use.refused.toLocaleString(language)}</td>
                    <td className={CELL}>{use.kind === 'model' ? dollarsIn(language, use.costUsd) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {shown.length < uses.length && (
          <Button className="mt-3" onClick={() => setAll(true)}>
            {t('runs.find.uses.more', { count: uses.length })}
          </Button>
        )}
      </KnownPart>
    </div>
  )
}
