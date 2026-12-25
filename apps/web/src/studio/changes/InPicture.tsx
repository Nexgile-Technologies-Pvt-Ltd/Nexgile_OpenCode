/** A comparison in the picture (STU-7): one of the two versions, with a word on each step that is new, changed, moved or deleted. */
import { useCallback, useId, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioComparison } from '@nexgile/platform-client'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import type { PictureStep, StepMarks } from '../canvas/picture'
import { WorkflowCanvas } from '../canvas/WorkflowCanvas'
import type { StudioClient } from '../home-store'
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

interface OneSide extends CheckedFiles {
  files: PackageFiles
}
const NOTHING: PackageFiles = new Map()

export interface PictureProps {
  client: StudioClient
  orgId: string
  projectId: string
  comparison: StudioComparison
  /** The newest version, which the page has already. */
  newest: { version: number; files: PackageFiles }
  talk: Talk
  titles: TitlesOf
  place: { workflow: string | null; step: string | null; side: Side }
  pathOf(place: Partial<Place>): string
}

export function InPicture({ client, orgId, projectId, comparison, newest, talk, titles, place, pathOf }: PictureProps) {
  const { t } = useTranslation()
  const choice = useId()
  const { from, to, changes } = comparison
  const read = useCallback(async (signal: AbortSignal): Promise<Record<Side, OneSide>> => {
    const sideOf = async (version: number | null): Promise<OneSide> => {
      let files = NOTHING
      if (version === newest.version) files = newest.files
      else if (version !== null) {
        const encoder = new TextEncoder()
        files = new Map((await client.call('studio.versions.package', { params: { orgId, projectId, version } }, { signal })).files.map(({ path, content }) => [path, encoder.encode(content)]))
      }
      return { files, ...checkFiles(files) }
    }
    const [before, after] = await Promise.all([sideOf(from), sideOf(to)])
    return { before, after }
  }, [client, orgId, projectId, from, to, newest])
  const { value: sides, error, again } = useRead(read)
  const pairs = useMemo(() => (sides ? workflowPairs(sides.before.files, sides.after.files, changes) : []), [sides, changes])
  // The workflow of the change that stands first, unless the address names one
  const first = changes.find(({ part, id }) => part === 'workflows' && pairs.some((pair) => pair.id === id))?.id
  const pair = pairs.find(({ id, before }) => id === place.workflow || before === place.workflow) ?? pairs.find(({ id }) => id === first) ?? pairs[0]
  const side: Side = !pair ? 'after' : pair.after === null ? 'before' : pair.before === null ? 'after' : place.side

  const go = useCallback((next: Partial<Place>) => navigateShell(pathOf({ form: 'picture', ...next }), { replace: true }), [pathOf])
  const pairId = pair?.id
  const onStep = useCallback((step: string | null) => go({ workflow: pairId ?? null, side: side === 'before' ? 'before' : null, step }), [go, pairId, side])

  const file = pair && `workflows/${pair[side]}.yaml`
  // The picture of the newer version cannot show them, so it says how many the older one has
  const deleted = useMemo(() => (sides && pair ? deletedSteps(pair, sides.before.read.package.model, sides.after.read.package.model, changes) : 0), [sides, pair, changes])
  const markOf = useMemo(() => (sides && pair ? stepMarks(pair, sides.before.read.package.model, sides.after.read.package.model, changes, side) : null), [sides, pair, changes, side])
  const marks = useMemo<StepMarks | undefined>(() => markOf ? {
    wordOf: (step) => {
      const mark = markOf(step)?.mark
      return mark ? t(WORDS[mark]) : null
    },
    about: (step) => <WhatChanged step={step} found={markOf(step)} titles={titles} talk={talk} />,
  } : undefined, [markOf, t, titles, talk])

  if (error !== null) return <div className="p-4"><Problem error={error} onRetry={again} /></div>
  if (!sides) return <div className="p-4"><Reading text={t('studio.project.loading')} /></div>
  if (!pair || !file) return <p className="p-4 text-label">{t('studio.changes.picture.noWorkflow')}</p>
  const { files, read: { package: { model } }, findings } = sides[side]
  const versionOf = { before: from, after: to }
  return (
    <WorkflowCanvas key={`${pair.id} ${side}`} files={files} model={model} path={file} findings={findings} step={place.step} onStep={onStep} {...(marks && { marks })}>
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
            <button key={one} type="button" aria-pressed={side === one} onClick={() => go({ workflow: pair.id, side: one === 'before' ? 'before' : null })} className={`h-7 rounded-md px-2 text-label-sm font-medium hover:bg-fill-hover ${FOCUS} ${side === one ? 'bg-fill-selected' : ''}`} data-choose-side={one}>{t('studio.changes.version', { version: versionOf[one] })}</button>
          ))}
        </div>
      )}
      <p role="status" className="text-label-sm text-secondary" data-picture-note="">
        {!markOf ? t('studio.changes.picture.noMarks') : side === 'after' && deleted > 0 ? t('studio.changes.picture.deletedSteps', { count: deleted, version: from }) : ''}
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
