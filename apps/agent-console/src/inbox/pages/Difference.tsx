/**
 * What commits change in the files of a Git repository, line by line, as people know it from a review (TOL-5): what is gone in red, what is new in green, with three
 * lines around both. A picture stands there as it was and as it is. Colours are never alone: each line has its sign, and whoever listens hears the word.
 */
import { useState } from 'react'
import { useMoreLines, usePageSearch } from '@nexgile/ui/page-search'
import { addressOf, type Answer } from '../../api/client.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { sizeOf } from '../../ui/size.ts'

export type ChangeOfFiles = Answer<'approvals.change'>
type OneFile = ChangeOfFiles['files'][number]

/** So many files stand there at once, and so many lines of them are open when the page comes. The others open with a press. */
const [FILES, OPEN_LINES] = [50, 400]

export function Difference({ area, approval, files }: { area: string; approval: string; files: readonly OneFile[] }) {
  const { t } = useTexts()
  const [shown, setShown] = useMoreLines(FILES)
  let lines = 0
  return (
    <div className="space-y-2" data-difference>
      <ul className="space-y-2">
        {files.slice(0, shown).map((file) => {
          lines += file.hunks.reduce((sum, hunk) => sum + hunk.lines.length, 0)
          return <li key={file.path}><FileOf file={file} area={area} approval={approval} isOpen={lines <= OPEN_LINES} /></li>
        })}
      </ul>
      {files.length > shown && <Button onClick={() => setShown(shown + FILES)}>{t('runs.long.more', { count: Math.min(FILES, files.length - shown) })}</Button>}
    </div>
  )
}

function FileOf({ file, area, approval, isOpen: isOpenFirst }: { file: OneFile; area: string; approval: string; isOpen: boolean }) {
  const { t } = useTexts()
  const [isOpen, setOpen] = useState(isOpenFirst)
  // the browser opens a fold by itself when its search finds something in it
  const isSearched = usePageSearch()
  const { path, from, is, kind, added, removed, hunks } = file
  const name = visible(path)
  return (
    <details open={isOpen} onToggle={({ currentTarget }) => setOpen(currentTarget.open)} className="rounded-lg border border-subtle" data-file={path}>
      <summary className="flex min-h-9 cursor-pointer flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-1.5 text-label hover:bg-fill-hover pointer-coarse:min-h-11">
        <code className="min-w-0 flex-1 basis-40 font-mono text-mono-ui wrap-anywhere">{name}</code>
        {(is === 'new' || is === 'gone') && <Pill tone={is === 'new' ? 'good' : 'bad'}>{t(`inbox.change.is.${is}`)}</Pill>}
        {is === 'moved' && <span className="text-secondary wrap-anywhere">{t('inbox.change.is.moved', { from: visible(from ?? '') })}</span>}
        {(kind === 'program' || kind === 'link' || kind === 'other') && <Pill tone="info">{t(`inbox.change.kind.${kind}`)}</Pill>}
        {hunks.length > 0 && <span className="text-secondary tabular-nums">{t('inbox.change.lines', { added, removed })}</span>}
      </summary>
      {(isOpen || isSearched) && (
        <div className="border-t border-subtle">
          <WhatIsOther file={file} area={area} approval={approval} />
          {hunks.length > 0 && (
            // a long line is read to its end by moving the box, also with the keys
            <div role="region" aria-label={t('inbox.change.title', { path: name })} tabIndex={0} className="max-h-128 overflow-auto font-mono text-mono-ui leading-relaxed [font-variant-ligatures:none] print:max-h-none">
              <div className="w-max min-w-full">{hunks.map((hunk) => <HunkOf key={`${hunk.before} ${hunk.after}`} hunk={hunk} />)}</div>
            </div>
          )}
        </div>
      )}
    </details>
  )
}

const LOOKS = { same: '', new: 'bg-success-tint', gone: 'bg-destructive-tint' }
const SIGNS = { same: ' ', new: '+', gone: '−' }

function HunkOf({ hunk: { before, after, lines } }: { hunk: OneFile['hunks'][number] }) {
  const { t } = useTexts()
  return (
    <div className="border-b border-subtle last:border-b-0">
      <p className="bg-sunken px-3 text-secondary select-none">{t('inbox.change.from', { line: after === 0 ? before : after })}</p>
      {lines.map(({ is, text }, nth) => {
        const Line = is === 'new' ? 'ins' : is === 'gone' ? 'del' : 'div'
        return (
          <Line key={nth} data-line={is} className={`block px-3 whitespace-pre no-underline ${LOOKS[is]}`}>
            <span aria-hidden className="inline-block w-[2ch] select-none">{SIGNS[is]}</span>
            {is !== 'same' && <span className="sr-only">{t(`inbox.change.line.${is}`)} </span>}
            {visible(text)}
          </Line>
        )
      })}
    </div>
  )
}

/** What stands there in place of lines, or beside them. */
function WhatIsOther({ file: { path, isBinary, isLong, isHidden, isEndOther, pictures, hunks, size: { before, after } }, area, approval }: { file: OneFile; area: string; approval: string }) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  const sizes = { before: before === null ? '' : sizeOf(language, before), after: after === null ? '' : sizeOf(language, after) }
  const says =
    isHidden ? t('inbox.change.hidden')
    : isLong ? t('inbox.change.long')
    : isBinary ? t(before === null ? 'inbox.change.binary.new' : after === null ? 'inbox.change.binary.gone' : 'inbox.change.binary', sizes)
    : isEndOther ? t('inbox.change.end')
    : hunks.length === 0 ? t('inbox.change.nothing') : null
  return (
    <>
      {pictures && (
        <div className="grid gap-3 p-3 sm:grid-cols-2">
          {(['before', 'after'] as const).map((when) => pictures[when] !== null && (
            <figure key={when} className="min-w-0 space-y-1">
              <figcaption className="text-label text-secondary">{t(`inbox.change.picture.${when}`)}</figcaption>
              {/* a light and a dark sign both show on this ground */}
              <img
                src={address.base + addressOf('approvals.change_picture', { area, approval }, { name: pictures[when] })} alt={t(`inbox.change.picture.${when}.of`, { path: visible(path) })} loading="lazy"
                className="max-h-80 max-w-full rounded border border-subtle bg-sunken object-contain"
              />
            </figure>
          ))}
        </div>
      )}
      {says && <p className="px-3 py-2 text-label text-secondary">{says}</p>}
    </>
  )
}
