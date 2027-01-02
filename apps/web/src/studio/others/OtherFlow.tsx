/**
 * Which flow a step of the kind `workflow` starts (FLW-5, docs/agents/other-packages.md): one of this project, or one of another project of the
 * company, in which releases. What it wants and gives stands in a table, as the chosen release says it, and nobody has to write it by hand.
 */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ExternalLink, TriangleAlert } from 'lucide-react'
import type { StepAt } from '@nexgile/agent-spec/edit'
import { workflowsOf } from '@nexgile/agent-picture/files'
import { isError, type PictureStep } from '@nexgile/agent-picture'
import { partOfPath, type Json } from '@nexgile/agent-spec/schema'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { formatNumber } from '../../format'
import type { Context } from '../canvas/facts'
import { FOCUS, Problem, Reading, SaidHere } from '../changes/parts'
import { speakerOf } from '../changes/phrase'
import { shapeLines } from '../data-words'
import { PANEL_BUTTON, PANEL_LABEL } from '../edit/panel'
import type { Editing } from '../edit/use-editing'
import { CONTROL } from '../form/inputs'
import { studioProjectPath } from '../paths'
import { expressionWords } from '../words'
import { choicesOf, choose, fitOf, newestIn, offersOf, releasesWith, type Fields } from './others'

export interface OtherFlowProps {
  editing: Editing
  context: Context
  step: PictureStep
  at: StepAt
  /** The file of the workflow. */
  path: string
}

/** These are asked for here, so that the form of the step does not ask for them again. */
export const ASKED_HERE: readonly string[] = ['package', 'release', 'workflow', 'expects']
/** From so many projects on, somebody looks for one by its name. */
const MANY = 12
const OWN = ''

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')
const fieldsOf = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {})

/** `wrongAt`: where it stands why this field is wrong, when that is said in another place of the part. */
function Labelled({ label, children, about, problem, wrongAt }: { label: string; children(id: string, describedBy: string | undefined): ReactNode; about?: string | null; problem?: string; wrongAt?: string | null }) {
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className={PANEL_LABEL}>{label}</label>
      {children(id, [about && `${id}-about`, problem && `${id}-problem`, wrongAt].filter(Boolean).join(' ') || undefined)}
      {about && <p id={`${id}-about`} className="text-label-sm text-secondary wrap-anywhere">{about}</p>}
      {problem && <p id={`${id}-problem`} dir="auto" className="text-label-sm text-destructive wrap-anywhere">{problem}</p>}
    </div>
  )
}

export function OtherFlow({ editing, context, step, at, path }: OtherFlowProps) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { files, findings, others, run, isLocked } = editing
  const { ask, caller, list, known, state } = others
  const fitProblem = `${useId()}-fit-problem`
  const now = step.value as Fields
  const [name, flow, range] = [textOf(now.package), textOf(now.workflow), textOf(now.release)]
  const isOther = name !== ''
  useEffect(() => ask(isOther ? name : undefined), [ask, isOther, name])

  const [wanted, setWanted] = useState('')
  const title = step.title || t('studio.canvas.noTitle')
  const other = known.find((one) => one.name === name)
  const place = list.find((one) => one.name === name)
  const offers = offersOf(other, 'workflow')
  const releases = releasesWith(other, 'workflow', flow)
  const newest = newestIn(releases, range)
  const say = useMemo(() => speakerOf(t, context.titles), [t, context.titles])
  const own = useMemo(() => workflowsOf(files).filter(({ id }) => id !== partOfPath(path)?.id), [files, path])
  const problemAt = (field: string) => findings.find((one) => one.file === path && isError(one) && step.path.every((part, index) => one.path[index] === part) && one.path[step.path.length] === field && one.path.length === step.path.length + 1)?.message

  const set = (fields: Fields, field: string) =>
    void run(Object.entries(fields).filter(([one, value]) => value !== undefined || now[one] !== undefined).map(([one, value]) => ({ do: 'setField' as const, file: path, step: at, path: [one], ...(value !== undefined && { value }) })), t('studio.edit.did.changed', { field, title }))
  const packageOf = (wantedName: string) => known.find((one) => one.name === wantedName)

  const open = list.filter(({ offers: some }) => some.some(({ kind }) => kind === 'workflow'))
  const isMany = open.length > MANY
  const word = lookedFor(wanted.trim())
  const found = isMany && word !== '' ? open.filter((one) => one.name === name || lookedFor(`${one.title}\n${one.name}\n${one.unit ?? ''}`).includes(word)) : open
  const twice = new Set(open.map((one) => one.title).filter((one, index, all) => all.indexOf(one) !== index))
  const labelOf = (one: (typeof open)[number]) => [twice.has(one.title) ? `${one.title} (${one.name})` : one.title, one.unit].filter(Boolean).join(' · ')
  const shut = list.length - open.length

  const fit = isOther && flow !== '' ? fitOf('workflow', now, caller, other) : null
  const input = fieldsOf(fieldsOf(now.expects).input)
  const [wants, gives] = [Object.keys(fieldsOf(input.properties)), fieldsOf(now.expects).output as Json | undefined]
  const required = Array.isArray(input.required) ? input.required : []
  const gets = fieldsOf(now.with)
  const version = newest?.version ?? null

  return (
    <section aria-label={t('studio.others.label')} className="flex min-w-0 flex-col gap-3" data-other-flow={isOther ? name : 'own'}>
      <Labelled label={t('studio.others.project')} problem={problemAt('package')} wrongAt={fit?.state === 'no_project' ? fitProblem : null}>
        {(id, describedBy) => (
          <>
            {isMany && (
              <input type="search" value={wanted} aria-label={t('studio.others.search')} placeholder={t('studio.others.search')} onChange={(event) => setWanted(event.target.value)} className={`${CONTROL} min-h-8`} data-other-search="" />
            )}
            <select
              id={id} value={name} disabled={isLocked} aria-describedby={describedBy} aria-invalid={problemAt('package') !== undefined || fit?.state === 'no_project' || undefined} className={`${CONTROL} select-long-label min-h-8`} data-other-project=""
              onChange={({ target: { value } }) => {
                if (value === name) return
                set(choose('workflow', now, value === OWN ? undefined : packageOf(value)), t('studio.others.project'))
                setWanted('')
              }}
            >
              <option value={OWN}>{t('studio.others.own')}</option>
              {isOther && !open.some((one) => one.name === name) && <option value={name}>{other?.title ?? name}</option>}
              {found.map((one) => <option key={one.name} value={one.name}>{labelOf(one)}</option>)}
            </select>
          </>
        )}
      </Labelled>
      <SaidHere>{isMany && word !== '' && <p className="text-label-sm text-secondary" data-other-found={found.length}>{t('studio.others.found', { count: found.length })}</p>}</SaidHere>
      {state === 'reading' && <Reading text={t('studio.others.reading')} />}
      {state === 'failed' && <Problem error={others.error} onRetry={others.again} />}
      {state === 'there' && !isOther && open.length === 0 && <p className="text-label-sm text-secondary wrap-anywhere" data-no-others="">{t('studio.others.none', { name: caller })}</p>}
      {state === 'there' && !isOther && open.length > 0 && shut > 0 && <p className="text-label-sm text-secondary wrap-anywhere" data-shut={shut}>{t('studio.others.shut', { count: shut, name: caller })}</p>}
      {others.isMore && <p className="text-label-sm text-secondary">{t('studio.others.more', { count: list.length })}</p>}

      {!isOther && (
        <Labelled label={t('studio.others.flow')} problem={problemAt('workflow')}>
          {(id, describedBy) => (
            <select id={id} value={flow} disabled={isLocked} aria-describedby={describedBy} aria-invalid={problemAt('workflow') !== undefined || undefined} className={`${CONTROL} select-long-label min-h-8`} onChange={({ target: { value } }) => set({ workflow: value || undefined }, t('studio.others.flow'))} data-own-flow="">
              {flow === '' && <option value="" disabled>{t('studio.form.choose')}</option>}
              {flow !== '' && !own.some((one) => one.id === flow) && <option value={flow}>{t('studio.form.missing', { name: flow })}</option>}
              {own.map((one) => <option key={one.id} value={one.id}>{one.title && one.title !== one.id ? `${one.title} (${one.id})` : one.id}</option>)}
            </select>
          )}
        </Labelled>
      )}

      {isOther && (offers.length > 1 || releases.length === 0) && other && (
        <Labelled label={t('studio.others.flow')} wrongAt={releases.length === 0 ? fitProblem : null}>
          {(id, describedBy) => (
            <select id={id} value={flow} disabled={isLocked} aria-describedby={describedBy} className={`${CONTROL} select-long-label min-h-8`} aria-invalid={releases.length === 0 || undefined} onChange={({ target: { value } }) => set(choose('workflow', now, other, { id: value }), t('studio.others.flow'))} data-other-id="">
              {flow === '' && <option value="" disabled>{t('studio.form.choose')}</option>}
              {flow !== '' && releases.length === 0 && <option value={flow}>{t('studio.others.notOffered', { name: flow })}</option>}
              {offers.map((one) => <option key={one.id} value={one.id}>{one.title === one.id ? one.id : `${one.title} (${one.id})`}</option>)}
            </select>
          )}
        </Labelled>
      )}

      {isOther && flow !== '' && releases.length > 0 && (
        <Labelled label={t('studio.others.release')} about={version === null ? null : t(version === range ? 'studio.others.release.only' : 'studio.others.release.later', { version, range })} wrongAt={version === null ? fitProblem : null}>
          {(id, describedBy) => (
            <select id={id} value={range} disabled={isLocked} aria-describedby={describedBy} aria-invalid={version === null || undefined} className={`${CONTROL} select-long-label min-h-8`} onChange={({ target: { value } }) => set(choose('workflow', now, other, { id: flow, release: value }), t('studio.others.release'))} data-other-release="">
              {version === null && <option value={range}>{t('studio.others.release.none', { range })}</option>}
              {choicesOf(releases, range).map((one) => (
                <option key={one.value} value={one.value}>
                  {one.is === 'newest' ? t('studio.others.release.newest', { version: one.version, count: releases.length, total: formatNumber(releases.length) }) : one.is === 'range' ? t('studio.others.release.range', { version: one.version, range: one.value }) : t('studio.others.release.exact', { version: one.version })}
                </option>
              ))}
            </select>
          )}
        </Labelled>
      )}

      {isOther && wants.length > 0 && (
        <table className="w-full table-fixed border-collapse text-start text-label-sm" data-other-gets={wants.length}>
          <caption className="sr-only">{t('studio.others.gets.about')}</caption>
          <thead><tr>{[t('studio.others.wants'), t('studio.others.gets')].map((column) => <th key={column} scope="col" className="border-b border-border px-2 py-1.5 text-start font-normal text-secondary">{column}</th>)}</tr></thead>
          <tbody>
            {wants.map((field) => {
              const value = gets[field]
              const called = textOf(fieldsOf(fieldsOf(input.properties)[field]).title)
              return (
                <tr key={field} className="border-b border-border last:border-0" data-wants={field}>
                  <th scope="row" dir="auto" className="px-2 py-1.5 text-start align-top font-normal wrap-anywhere">{field}{called && <span className="block text-secondary">{called}</span>}</th>
                  <td dir="auto" className="px-2 py-1.5 align-top wrap-anywhere">
                    {value === undefined || value === '' ? (required.includes(field) ? <span className="font-medium text-destructive">{t('studio.others.gets.missing')}</span> : <span className="text-secondary">{t('studio.others.gets.nothing')}</span>)
                      : typeof value === 'string' ? expressionWords(t, value, context.titles) : JSON.stringify(value)}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      {isOther && now.expects !== undefined && (
        <div className="min-w-0 text-label-sm" data-other-gives="">
          <p className={PANEL_LABEL}>{t('studio.others.gives')}</p>
          {gives === undefined ? <p className="text-secondary">{t('studio.others.gives.nothing')}</p> : <ul role="list" className="mt-1 flex flex-col gap-0.5">{shapeLines(gives, say).map((line, index) => <li key={index} dir="auto" className="wrap-anywhere">{line}</li>)}</ul>}
          {fieldsOf(now.expects).changes === true && <p className="mt-1" data-other-changes="">{t('studio.others.changes')}</p>}
        </div>
      )}

      {/* What was just read is said once, and not each time that something else changes */}
      <div role="status" className="flex min-w-0 flex-col items-start gap-2 empty:sr-only" data-fit={state === 'there' ? fit?.state : undefined}>
        {state === 'there' && fit && (fit.state === 'fits' || fit.state === 'differs') && (
          <p className="flex min-w-0 items-start gap-1.5 text-label-sm"><Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent" /><span>{t('studio.others.allowed')}</span></p>
        )}
        {state === 'there' && fit && fit.state !== 'fits' && fit.state !== 'differs' && (
          <p className="flex min-w-0 items-start gap-1.5 text-label-sm"><TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
            <span id={fitProblem} dir="auto" className="min-w-0 wrap-anywhere">
              {fit.state === 'misfit' ? t('studio.others.misfit', { version: fit.version, why: fit.message })
                : fit.state === 'shut_later' ? t('studio.others.shutLater', { version: fit.version, shut: fit.shut })
                : fit.state === 'no_project' ? t('studio.others.noProject', { name })
                : fit.state === 'no_release' ? t('studio.others.noRelease', { range })
                : t('studio.others.notOpen', { name: caller })}
            </span>
          </p>
        )}
      </div>
      {state === 'there' && fit && (fit.state === 'misfit' || fit.state === 'differs') && (
        <div className="flex min-w-0 flex-col items-start gap-1.5">
          {fit.state === 'differs' && <p className="text-label-sm text-secondary">{t('studio.others.differs', { version: fit.version })}</p>}
          <button type="button" disabled={isLocked} className={PANEL_BUTTON} onClick={() => set(choose('workflow', now, other, { id: flow, release: range }), t('studio.others.expects'))} data-take-over="">{t('studio.others.takeOver', { version: fit.version })}</button>
        </div>
      )}
      {isOther && place && (
        <ShellLink href={studioProjectPath(org.slug, place.projectId, 'picture', { workflow: flow || null })} className={`inline-flex min-h-8 items-center gap-1.5 self-start text-label-sm font-medium text-accent hover:text-foreground ${FOCUS}`} data-open-other="">
          <ExternalLink aria-hidden="true" className="size-4 shrink-0" />{t('studio.others.open', { title: place.title })}
        </ShellLink>
      )}
    </section>
  )
}
