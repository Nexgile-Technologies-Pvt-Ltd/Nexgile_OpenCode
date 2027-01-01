/**
 * Words in all files of the project (STU-6), above the list of files. While words are asked for, the places take the place of that list.
 * They are looked for in what stands in the editor, saved or not.
 */
import { forwardRef, useDeferredValue, useId, useMemo, useState, type MouseEvent, type ReactNode } from 'react'
import { Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { ShellLink } from '../../shell/ShellLink'
import { FOCUS_INSIDE } from '../changes/parts'
import { findWords, type Found } from './find'

export interface FindInFilesProps {
  files: PackageFiles
  hrefOf(path: string, line?: number): string
  onOpen(place: Found): void
  /** What stands here while nothing is looked for: the list of files, where there is room for one. */
  children?: ReactNode
}

function FoundPlace({ place, hrefOf, onOpen }: { place: Found } & Pick<FindInFilesProps, 'hrefOf' | 'onOpen'>) {
  const { t } = useTranslation()
  const { file, line, at, length, text, start, isCut } = place
  const click = (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    onOpen(place)
  }
  return (
    <li>
      <ShellLink href={hrefOf(file, line)} onClick={click} className={`flex min-w-0 items-baseline gap-2 rounded-md px-1.5 py-1 text-label-sm hover:bg-fill-hover ${FOCUS_INSIDE}`} data-found-line={`${line}:${at}`}>
        <span className="shrink-0 text-caption tabular-nums text-secondary"><span className="sr-only">{t('studio.code.find.line', { line })}</span><span aria-hidden="true">{line}</span></span>
        <span dir="ltr" className="min-w-0 flex-1 truncate font-mono text-caption">{isCut && '…'}{text.slice(0, start)}<mark className="rounded-sm bg-info-tint text-foreground">{text.slice(start, start + length)}</mark>{text.slice(start + length)}</span>
      </ShellLink>
    </li>
  )
}

export const FindInFiles = forwardRef<HTMLInputElement, FindInFilesProps>(function FindInFiles({ files, hrefOf, onOpen, children }, ref) {
  const { t } = useTranslation()
  const id = useId()
  const [words, setWords] = useState('')
  const [sameCase, setSameCase] = useState(false)
  // The letter is there first, and what it finds a moment later
  const [asked, inFiles] = [useDeferredValue(words), useDeferredValue(files)]
  const found = useMemo(() => (asked === '' ? null : findWords(inFiles, asked, sameCase)), [asked, inFiles, sameCase])
  const byFile = useMemo(() => {
    const groups = new Map<string, Found[]>()
    for (const place of found?.places ?? []) {
      const others = groups.get(place.file)
      if (others) others.push(place)
      else groups.set(place.file, [place])
    }
    return [...groups]
  }, [found])
  return (
    <>
      <div role="search" className="flex min-w-0 flex-col gap-1">
        <label htmlFor={id} className="flex h-9 min-w-0 items-center gap-2 rounded-lg border border-[color:var(--border-control)] bg-raised px-2.5 focus-within:ring-2 focus-within:ring-accent">
          <span className="sr-only">{t('studio.code.find.label')}</span>
          <Search aria-hidden="true" className="size-4 shrink-0 text-secondary" />
          <input
            ref={ref} id={id} type="search" dir="auto" value={words} placeholder={t('studio.code.find.label')} autoComplete="off" spellCheck={false} aria-keyshortcuts="Control+Shift+F" aria-describedby={`${id}-count`} data-find-in-files=""
            onChange={(event) => setWords(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape' && words !== '') { event.preventDefault(); setWords('') } }}
            className="h-full min-w-0 flex-1 bg-transparent text-label-sm outline-none placeholder:text-tertiary"
          />
        </label>
        {words !== '' && (
          <label className="flex items-center gap-1.5 text-label-sm text-secondary">
            <input type="checkbox" checked={sameCase} onChange={(event) => setSameCase(event.target.checked)} className="size-4 accent-[var(--accent-solid)]" />
            {t('studio.code.words.matchCase')}
          </label>
        )}
        <p id={`${id}-count`} role="status" className="text-label-sm text-secondary empty:sr-only" data-found={found?.count}>
          {found && (found.count === 0 ? t('studio.code.find.none') : t('studio.code.find.count', { count: found.count, files: t('studio.code.find.files', { count: found.files }) }))}
        </p>
      </div>
      {/* It keeps which groups the person opened */}
      <div className={found === null ? 'contents' : 'hidden'}>{children}</div>
      {byFile.length > 0 && (
        <nav aria-label={t('studio.code.find.places')} className="flex min-h-0 min-w-0 flex-col gap-2 overflow-y-auto max-[49.99rem]:max-h-[40dvh] min-[50rem]:flex-1">
          {byFile.map(([file, places]) => (
            <section key={file} data-found-file={file}>
              <h3 dir="ltr" className="rounded-md bg-raised px-2 py-1.5 text-label-sm font-semibold wrap-anywhere">{file}</h3>
              <ul role="list" className="flex flex-col">
                {places.map((place) => <FoundPlace key={`${place.line}:${place.at}`} place={place} hrefOf={hrefOf} onOpen={onOpen} />)}
              </ul>
            </section>
          ))}
          {found!.count > found!.places.length && <p className="px-1.5 text-label-sm text-secondary" data-found-more="">{t('studio.code.find.more', { count: found!.count - found!.places.length })}</p>}
        </nav>
      )}
    </>
  )
})
