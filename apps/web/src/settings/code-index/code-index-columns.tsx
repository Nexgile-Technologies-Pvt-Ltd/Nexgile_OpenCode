/** The columns of the card "Index of your code" (tested on their own: `code-index.test.tsx`). */
import { ExternalLink } from 'lucide-react'
import type { HostedCodeIndex } from '@nexgile/platform-client'
import { formatBytes, formatDateTime, formatNumber, formatRelative } from '../../format'
import { nameProps } from '../../shell/display'
import type { SettingsColumn } from '../components/SettingsTable'
import { shortSha } from '../LastCommitsPanel'
import { Pill } from '../signing/SigningKeyParts'
import { markOf, notesOf, type Translate } from './code-index-model'

const TICK = 'size-4 accent-accent-solid'
/** A box to be pressed with a finger, that does not make its row higher. */
const TICK_AREA = '-m-1.5 grid size-8 cursor-pointer place-items-center pointer-coarse:size-11'

export interface Choosing {
  chosen: ReadonlySet<string>
  /** Of the rows that are shown. */
  areAll: boolean
  isBusy: boolean
  toggle(id: string): void
  toggleAll(): void
}

function Commit({ row, t }: { row: HostedCodeIndex; t: Translate }) {
  const mark = markOf(row, t)
  const { index } = row
  const sha = index && shortSha(index.commit)
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {index && (index.commitUrl
        ? (
            <a href={index.commitUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-accent hover:underline" title={index.commit} aria-label={t('web.settings.git.lastCommits.open', { commit: sha! })}>
              {sha}
              <ExternalLink aria-hidden="true" className="size-3.5" />
            </a>
          )
        : <span className="font-mono" title={index.commit}>{sha}</span>)}
      {mark && <Pill tone={mark.tone} data-code-index-state={row.state}>{mark.text}</Pill>}
    </span>
  )
}

function Age({ row, now, t }: { row: HostedCodeIndex; now: number; t: Translate }) {
  if (!row.index) return null
  const { builtAt, pushedAt } = row.index
  const title = pushedAt ? t('web.settings.git.codeIndex.builtAndPushed', { built: formatDateTime(builtAt), pushed: formatDateTime(pushedAt) }) : t('web.settings.git.codeIndex.built', { built: formatDateTime(builtAt) })
  return <time dateTime={builtAt} title={title}>{formatRelative(builtAt, now)}</time>
}

const sizeWords = (index: NonNullable<HostedCodeIndex['index']>, t: Translate): string => t('web.settings.git.codeIndex.files', { count: index.files, number: formatNumber(index.files) })

export function codeIndexColumns(now: number, t: Translate, choosing: Choosing | null): SettingsColumn<HostedCodeIndex>[] {
  return [
    ...(choosing
      ? [{
          key: 'choose',
          header: (
            <label className={TICK_AREA}>
              <input
                type="checkbox" className={TICK} checked={choosing.areAll} aria-label={t('web.settings.git.codeIndex.chooseAll')} aria-disabled={choosing.isBusy}
                ref={(box: HTMLInputElement | null) => { if (box) box.indeterminate = !choosing.areAll && choosing.chosen.size > 0 }}
                onChange={() => { if (!choosing.isBusy) choosing.toggleAll() }} data-code-index-choose-all=""
              />
            </label>
          ),
          className: 'w-px !pe-0 align-top',
          cell: (row: HostedCodeIndex) => (
            <label className={TICK_AREA}>
              <input
                type="checkbox" className={TICK} checked={choosing.chosen.has(row.repositoryId)} aria-disabled={choosing.isBusy} aria-label={t('web.settings.git.codeIndex.chooseOf', { name: row.fullName })}
                onChange={() => { if (!choosing.isBusy) choosing.toggle(row.repositoryId) }} data-code-index-choose={row.fullName}
              />
            </label>
          ),
        }]
      : []),
    {
      key: 'repository',
      header: t('web.settings.git.columnRepository'),
      className: 'align-top',
      cell: (row) => {
        const notes = notesOf(row, now, t)
        return (
          <div className="flex min-w-28 flex-col gap-0.5" data-code-index-row={row.fullName}>
            <span className="font-medium wrap-anywhere" {...nameProps(row.fullName)} />
            {/* where the card has no room for their columns */}
            {row.index && <span className="text-caption text-secondary @lg:hidden"><Age row={row} now={now} t={t} /> · <span className="whitespace-nowrap">{formatBytes(row.index.bytes)}</span></span>}
            {notes.length > 0 && <span className="text-caption text-secondary" data-code-index-notes="">{notes.join(' ')}</span>}
          </div>
        )
      },
    },
    { key: 'commit', header: t('web.settings.git.codeIndex.commit'), className: 'align-top', cell: (row) => <Commit row={row} t={t} /> },
    { key: 'age', header: t('web.settings.git.codeIndex.age'), wideOnly: 'small-table', className: 'whitespace-nowrap align-top', cell: (row) => <Age row={row} now={now} t={t} /> },
    {
      key: 'size', header: t('web.settings.git.codeIndex.size'), wideOnly: 'small-table', className: 'whitespace-nowrap align-top tabular-nums',
      cell: (row) => row.index && <span title={sizeWords(row.index, t)}>{formatBytes(row.index.bytes)}</span>,
    },
  ]
}
