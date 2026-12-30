/** A comparison in the picture (STU-7): one of the two versions, with a word on each step that is new, changed, moved or deleted. */
import { useCallback, useId, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioChange, StudioComparison } from '@nexgile/platform-client'
import { bytesOfWords, type PackageFiles } from '@nexgile/agent-spec/files'
import type { PictureStep, StepMarks } from '@nexgile/agent-picture'
import { WorkflowCanvas } from '../canvas/WorkflowCanvas'
import type { StudioClient } from '../home-store'
import type { KnownApps } from '../code/checking'
import { appsOf } from '../project/apps'
import { checkFiles, type CheckedFiles } from '../project/check'
import { navigateShell } from '../../shell/router'
import { deletedSteps, entryOf, stepMarks, workflowPairs, type Mark, type Place, type Side, type StepMark, type TitlesOf } from './comparison'
import { ChangeItem, type Talk } from './InWords'
import { FOCUS, Problem, Reading } from './parts'
import { useRead } from './use-read'

const WORDS: Readonly<Record<Mark, string>> = {
  new: 'studio.changes.mark.new', deleted: 'studio.changes.mark.deleted', changed: 'studio.changes.mark.changed', moved: 'studio.changes.mark.moved',
  movedChanged: 'studio.changes.mark.movedChanged', uses: 'studio.changes.mark.uses',
}

export interface OneSide extends CheckedFiles {
  files: PackageFiles
}
export type BothSides = Readonly<Record<Side, OneSide>>
const NOTHING: PackageFiles = new Map()
export const sideOf = (files: PackageFiles, apps: KnownApps): OneSide => ({ files, ...checkFiles(files, apps) })

interface SharedProps {
  talk: Talk
  titles: TitlesOf
  place: { workflow: string | null; step: string | null; side: Side }
  pathOf(place: Partial<Place>): string
}

export interface PictureProps extends SharedProps {
  client: StudioClient
  orgId: string
  projectId: string
  comparison: StudioComparison
  /** The newest version, which the page has already. */
  newest: { version: number; files: PackageFiles }
}

export function InPicture({ client, orgId, projectId, comparison: { from, to, of, changes }, newest, ...shared }: PictureProps) {
  const { t } = useTranslation()
  const ofId = of?.id
  const read = useCallback(async (signal: AbortSignal): Promise<BothSides> => {
    const filesOf = async (version: number | null, id = projectId): Promise<PackageFiles> => {
      if (version === null) return NOTHING
      if (version === newest.version && id === projectId) return newest.files
      return new Map((await client.call('studio.versions.package', { params: { orgId, projectId: id, version } }, { signal })).files.map(({ path, content }) => [path, bytesOfWords(content)]))
    }
    const [before, after] = await Promise.all([filesOf(from, ofId), filesOf(to)])
    const [appsBefore, appsAfter] = await Promise.all([appsOf(before), appsOf(after)])
    return { before: sideOf(before, appsBefore), after: sideOf(after, appsAfter) }
  }, [client, orgId, projectId, ofId, from, to, newest])
  const { value: sides, error, again } = useRead(read)
  const ofName = of?.name
  const names = useMemo(() => ({ before: ofName === undefined ? t('studio.changes.version', { version: from }) : t('studio.branches.versionOf', { version: from, branch: ofName }), after: t('studio.changes.version', { version: to }) }), [t, from, to, ofName])
  if (error !== null) return <div className="p-4"><Problem error={error} onRetry={again} /></div>
  if (!sides) return <div className="p-4"><Reading text={t('studio.project.loading')} /></div>
  return <PictureOfBoth sides={sides} changes={changes} before={from} names={names} {...shared} />
}

/** The picture of one side with the words of the comparison. `before`: the version of the older side, or null when there is none. */
export function PictureOfBoth({ sides, changes, before, names, talk, titles, place, pathOf }: SharedProps & { sides: BothSides; changes: readonly StudioChange[]; before: number | null; names: Readonly<Record<Side, string>> }) {
  const { t } = useTranslation()
  const choice = useId()
  const pairs = useMemo(() => workflowPairs(sides.before.files, sides.after.files, changes), [sides, changes])
  // The workflow of the change that stands first, unless the address names one
  const first = changes.find(({ part, id }) => part === 'workflows' && pairs.some((pair) => pair.id === id))?.id
  const pair = pairs.find(({ id, before }) => id === place.workflow || before === place.workflow) ?? pairs.find(({ id }) => id === first) ?? pairs[0]
  const side: Side = !pair ? 'after' : pair.after === null ? 'before' : pair.before === null ? 'after' : place.side

  const go = useCallback((next: Partial<Place>) => navigateShell(pathOf({ form: 'picture', ...next }), { replace: true }), [pathOf])
  const pairId = pair?.id
  const onStep = useCallback((step: string | null) => go({ workflow: pairId ?? null, side: side === 'before' ? 'before' : null, step }), [go, pairId, side])

  // The picture of the newer side cannot show them, so it says how many the older one has
  const deleted = useMemo(() => (pair ? deletedSteps(pair, sides.before.read.package.model, sides.after.read.package.model, changes) : 0), [sides, pair, changes])
  const markOf = useMemo(() => (pair ? stepMarks(pair, sides.before.read.package.model, sides.after.read.package.model, changes, side) : null), [sides, pair, changes, side])
  const marks = useMemo<StepMarks | undefined>(() => markOf ? {
    wordOf: (step) => {
      const mark = markOf(step)?.mark
      return mark ? t(WORDS[mark]) : null
    },
    about: (step) => <WhatChanged step={step} found={markOf(step)} titles={titles} talk={talk} />,
  } : undefined, [markOf, t, titles, talk])

  if (!pair) return <p className="p-4 text-label">{t('studio.changes.picture.noWorkflow')}</p>
  const { files, read: { package: { model } }, findings } = sides[side]
  return (
    <WorkflowCanvas key={`${pair.id} ${side}`} files={files} model={model} path={`workflows/${pair[side]}.yaml`} findings={findings} step={place.step} onStep={onStep} {...(marks && { marks })}>
      <div className="flex min-w-0 items-center gap-2">
        <label htmlFor={choice} className="shrink-0 text-label-sm font-medium">{t('studio.canvas.workflow')}</label>
        <select id={choice} value={pair.id} onChange={(event) => go({ workflow: event.target.value })} className={`h-8 max-w-64 min-w-0 truncate rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm ${FOCUS}`} data-choose-workflow="">
          {pairs.map(({ id, title, before, after, changes: count }) => (
            <option key={id} value={id}>{before === null ? t('studio.changes.picture.newWorkflow', { title }) : after === null ? t('studio.changes.picture.deletedWorkflow', { title }) : count > 0 ? t('studio.changes.picture.changedWorkflow', { title, count }) : title}</option>
          ))}
        </select>
      </div>
      {pair.before !== null && pair.after !== null && (
        <div role="group" aria-label={t('studio.changes.picture.side')} className="flex shrink-0 rounded-md border border-border p-0.5">
          {(['before', 'after'] as const).map((one) => (
            <button key={one} type="button" aria-pressed={side === one} onClick={() => go({ workflow: pair.id, side: one === 'before' ? 'before' : null })} className={`h-7 rounded-md px-2 text-label-sm font-medium hover:bg-fill-hover ${FOCUS} ${side === one ? 'bg-accent-tint text-accent' : ''}`} data-choose-side={one}>{names[one]}</button>
          ))}
        </div>
      )}
      <p role="status" className="text-label-sm text-secondary" data-picture-note="">
        {!markOf ? t('studio.changes.picture.noMarks') : side === 'after' && deleted > 0 ? t('studio.changes.picture.deletedSteps', { count: deleted, version: before }) : ''}
      </p>
    </WorkflowCanvas>
  )
}

function WhatChanged({ step, found, titles, talk }: { step: PictureStep; found: StepMark | null; titles: TitlesOf; talk: Talk }) {
  const { t } = useTranslation()
  const id = useId()
  if (!found) return null
  return (
    <section aria-labelledby={id} className="min-w-0 rounded-md border border-[color:var(--border-control)] p-3" data-step-changes={step.id}>
      <h4 id={id} className="text-label-sm font-semibold">{t(WORDS[found.mark])}</h4>
      <ul role="list" className="min-w-0">{found.changes.map((change, index) => <ChangeItem key={index} entry={entryOf(change, t, titles)} talk={talk} />)}</ul>
    </section>
  )
}
