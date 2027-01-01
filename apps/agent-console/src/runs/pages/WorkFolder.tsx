/** What goes out of a workbench (TOL-4): the files that it handed out, and its folder, which stays with the case for a time. */
import { useId, useMemo, useState } from 'react'
import { useMoreLines, usePageSearch } from '@nexgile/ui/page-search'
import { addressOf } from '../../api/client.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { useOpened } from '../../state/use-opened.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Icon } from '../../ui/Icon.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Failed } from '../../ui/Page.tsx'
import { sizeOf } from '../../ui/size.ts'
import { lengthIn } from '../lengths.ts'
import type { Times } from '../times.ts'
import { type FolderNode, treeOf, type Workbench } from '../workbench.ts'

export interface WorkFolderProps {
  /** The id of the title of its step: a run can have several workbenches. */
  of: string
  area: string
  run: string
  workbench: Workbench
  times: Times
}

const DAY = 86_400_000

export function WorkFolder({ of, area, run, workbench: { step, state, files, keepMs, keepUntil, isFolderGone, entries }, times }: WorkFolderProps) {
  const { t, language } = useTexts()
  const id = useId()
  const [isShown, setShown] = useOpened(`folder ${of}`, false)
  const isOver = state === 'over'
  const days = keepMs / DAY
  const stays =
    isFolderGone ? t(keepUntil === null ? 'workbenches.folder.none' : 'workbenches.folder.gone')
    : keepUntil !== null ? t('workbenches.folder.until', { at: times.moment(keepUntil) })
    : Number.isInteger(days) ? t('workbenches.folder.stays', { count: days }) : t('workbenches.folder.staysShort', { time: lengthIn(language, keepMs) })
  const mayOpen = !isFolderGone && entries > 0
  return (
    <section aria-labelledby={`${id} ${of}`} className="rounded-xl border bg-paper p-4 text-label" data-goes-out>
      <h3 id={id} className="text-label-lg font-semibold">{t('workbenches.files')}</h3>
      {files.length === 0 ? <p className="mt-2 text-secondary">{t(isOver ? 'workbenches.files.none.over' : 'workbenches.files.none')}</p> : (
        <ul className="mt-2 flex flex-wrap gap-2">
          {files.map(({ id, name, size }) => (
            <li key={id} className="max-w-full">
              <Link to={areaPath(area, 'runs', run, 'files', id)} className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full border border-control px-3 py-0.5 hover:bg-fill-hover pointer-coarse:min-h-11">
                <Icon name="file" />
                <span className="min-w-0 wrap-anywhere">{visible(name)}</span>
                <span className="shrink-0 text-secondary">{sizeOf(language, size)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-secondary">{stays}</p>
      {mayOpen && <Button aria-expanded={isShown} onClick={() => setShown(!isShown)} className="mt-3">{t(isShown ? 'workbenches.folder.hide' : 'workbenches.folder.show')}</Button>}
      {mayOpen && isShown && <Folder area={area} run={run} step={step} isOver={isOver} times={times} />}
    </section>
  )
}

function Folder({ area, run, step, isOver, times }: { area: string; run: string; step: string; isOver: boolean; times: Times }) {
  const { t } = useTexts()
  // it changes with each command, and whoever reads a list wants it to stand still
  const known = useAnswer('runs.workbench_folder', { params: { area, run }, query: { step } }, { every: 60 * 60_000 })
  const tree = useMemo(() => treeOf(known.data?.entries ?? []), [known.data])
  if (known.error && !known.data) return <div className="mt-3"><Failed error={known.error} /></div>
  if (!known.data) return <p className="mt-3 text-secondary">{t('workbenches.loads')}</p>
  return (
    <div className="mt-3" data-folder>
      {!isOver && (
        <div className="mb-2 flex flex-wrap items-center gap-2 text-secondary">
          <span>{t('workbenches.folder.asOf')}</span>
          <Button onClick={() => void known.refresh()}>{t('workbenches.folder.again')}</Button>
        </div>
      )}
      {tree.length === 0 ? <p className="text-secondary">{t('workbenches.folder.empty')}</p> : (
        <div role="group" aria-label={t('workbenches.folder.name')} tabIndex={0} className="max-h-96 overflow-auto rounded-md border border-subtle py-1">
          <Inside nodes={tree} area={area} run={run} step={step} times={times} />
        </div>
      )}
      {known.data.isCut && <p className="mt-2 text-secondary">{t('workbenches.folder.cut', { count: known.data.entries.length })}</p>}
    </div>
  )
}

type Place = { area: string; run: string; step: string; times: Times }

/** So many of one folder stand there at once: nobody reads ten thousand names. */
const PART = 200

function Inside({ nodes, ...place }: Place & { nodes: readonly FolderNode[] }) {
  const { t } = useTexts()
  const [shown, setShown] = useMoreLines(PART)
  return (
    <ul className="pl-4">
      {nodes.slice(0, shown).map((node) => <Entry key={node.path} node={node} {...place} />)}
      {nodes.length > shown && <li className="py-1"><Button onClick={() => setShown(shown + PART)}>{t('runs.long.more', { count: Math.min(PART, nodes.length - shown) })}</Button></li>}
    </ul>
  )
}

function Entry({ node: { name, entry, path, inside }, ...place }: Place & { node: FolderNode }) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  const [isOpen, setOpen] = useState(false)
  // the browser opens a fold by itself when its search finds something in it
  const isSearched = usePageSearch()
  if (entry === null || entry.kind === 'folder') return (
    <li>
      <details onToggle={({ currentTarget, target }) => target === currentTarget && setOpen(currentTarget.open)}>
        <summary className="min-h-8 cursor-pointer py-1 wrap-anywhere hover:bg-fill-hover pointer-coarse:min-h-11">{visible(name)}/</summary>
        {(isOpen || isSearched) && (inside.length > 0 ? <Inside nodes={inside} {...place} /> : <p className="pl-4 text-secondary">{t('workbenches.folder.empty')}</p>)}
      </details>
    </li>
  )
  return (
    <li className="flex min-h-8 flex-wrap items-baseline gap-x-3 py-1 pl-4 pointer-coarse:min-h-11">
      {entry.kind === 'link' ? <span className="wrap-anywhere">{visible(name)} <span className="text-secondary">{t('workbenches.folder.link', { to: visible(entry.to ?? '') })}</span></span> : (
        <a href={address.base + addressOf('runs.workbench_file', { area: place.area, run: place.run }, { step: place.step, path })} download className="wrap-anywhere underline underline-offset-2">{visible(name)}</a>
      )}
      {entry.size !== null && <span className="text-secondary tabular-nums">{sizeOf(language, entry.size)}</span>}
      {entry.changedAt !== null && <span className="text-secondary tabular-nums">{place.times.moment(entry.changedAt)}</span>}
    </li>
  )
}
