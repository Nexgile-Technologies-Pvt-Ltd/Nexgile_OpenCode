/**
 * A file that a step or an agent has written (FIL-4), as somebody sees it without saving it: its pages, its rows, its tree or its text, each of its versions, what is
 * different between two of them, and who still has to say yes. The Runtime decides who may open it, and says nothing of a version that this person may not see.
 */
import { wordOfType } from '@nexgile/agent-spec/file-kinds'
import { type ReactNode, useEffect, useState } from 'react'
import { addressOf, type Answer } from '../api/client.ts'
import { roleName } from '../ui/role-name.ts'
import { useTimes } from '../runs/pages/useTimes.ts'
import { useAnswer, useConsole, useTexts } from '../state/console.tsx'
import { Button, ButtonLink } from '../ui/Button.tsx'
import { FIELD } from '../ui/field.ts'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { Waiting } from '../ui/Page.tsx'
import { Said } from '../ui/Voice.tsx'
import { Comparison } from './Comparison.tsx'
import { DataLook } from './DataLook.tsx'
import { Picture, TableLook } from './MadeFile.tsx'
import { Pager } from './PageViewer.tsx'
import { EVERY_LONG_MS, MOST_WAITED_MS } from './waits.ts'

type Version = Answer<'files.versions'>['versions'][number]

export interface WrittenLookProps {
  area: string
  /** Its name and its kind are those of all its versions. */
  file: { id: string; name: string; type: string }
  /** What stands at the left of the buttons. */
  title?: ReactNode
  /** The level of the headings in it. Under an answer and on the page of a question there is none above it but the title of the page. */
  level?: 'h2' | 'h3'
  /** What else is known about the version that is shown. */
  about?(version: string): ReactNode
  /** Somebody decides about what is done with exactly this version. */
  isDecided?: boolean
  /** The PDF of a try, for which a text stands in. */
  standsIn?: boolean
  /** The version that is shown, where the address of the page names it. Without it, the choice stays in this part of the page. */
  version?: string
  onVersion?(version: string): void
  /** The page of the file, where the address names it. */
  pageShown?: number
  goTo?(page: number): void
  /** Its pages are counted now. */
  onCounted?(): void
}

export function WrittenLook({ area, file, title, level = 'h2', about, isDecided = false, standsIn = false, version, onVersion, ...paging }: WrittenLookProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  const [own, setOwn] = useState(file.id)
  const [isCompared, setCompared] = useState(false)
  const [isText, setText] = useState(false)
  const [other, setOther] = useState<string | null>(null)
  const id = version ?? own
  // the list stays while another version is chosen, and the field in which somebody has chosen it keeps the focus
  const versions = useAnswer('files.versions', { params: { area, file: file.id } }).data?.versions ?? []
  const { data } = useAnswer('files.versions', { params: { area, file: id } })
  const now = versions.find((one) => one.id === id)
  const [newest] = versions
  // the one before it: that is what somebody has changed
  const against = versions.find((one) => one.id === other && one.id !== id) ?? versions.find((one) => now && one.version < now.version) ?? versions.find((one) => one.id !== id)
  const times = useTimes(versions.at(-1)?.addedAt, newest?.addedAt)
  const nameOf = ({ version: number, addedAt }: Version): string => t('written.version.at', { version: number, time: times.moment(addedAt) })
  const choose = (to: string): void => {
    setOther(null)
    if (onVersion) onVersion(to)
    else setOwn(to)
  }
  const shown = { ...file, id }
  const word = wordOfType(file.type)
  const isPicture = word === 'picture'
  return (
    <div className="min-w-0 space-y-3">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          {title}
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {now && versions.length > 1 && (
              <div className="min-w-0">
                <select value={id} aria-label={t('written.version.choose')} onChange={(event) => choose(event.target.value)} className={`${FIELD} field-sizing-content`}>
                  {versions.map((one) => (
                    <option key={one.id} value={one.id}>
                      {one.id === id ? t('written.version.of', { version: one.version, count: newest!.version }) : nameOf(one)}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {now && against && (
              <Button aria-pressed={isCompared} className="aria-pressed:border-accent aria-pressed:bg-accent-tint" onClick={() => setCompared(!isCompared)}>
                {t('written.compare.with', { version: against.version })}
              </Button>
            )}
            {(word === 'web' || word === 'json') && !isCompared && (
              <Button aria-pressed={isText} className="aria-pressed:border-accent aria-pressed:bg-accent-tint" onClick={() => setText(!isText)}>
                {t('written.text')}
              </Button>
            )}
            <ButtonLink href={address.base + addressOf('files.content', { area, file: id })} target="_blank" rel="noopener" aria-label={t('written.download.of', { name: visible(file.name) })}>
              {t('written.download')}
            </ButtonLink>
          </div>
        </div>
        {about && <div className="mt-2">{about(id)}</div>}
      </div>
      {now && newest && newest.id !== id && <Notice>{t(isDecided && id === file.id ? 'written.newer.decided' : 'written.newer', { version: now.version, newest: newest.version })}</Notice>}
      {isDecided && id !== file.id && <Notice>{t('written.other.decided')}</Notice>}
      {isCompared && now && against ? (
        <>
          {versions.length > 2 && (
            <label className="flex flex-wrap items-center gap-2 text-label">
              <span className="text-secondary">{t('written.compare.choose')}</span>
              <select value={against.id} onChange={(event) => setOther(event.target.value)} className={`${FIELD} field-sizing-content`}>
                {versions.filter((one) => one.id !== id).map((one) => (
                  <option key={one.id} value={one.id}>
                    {nameOf(one)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {isPicture ? (
            // what is different between two pictures, only somebody who looks at them can say
            <>
              <Said key={`${id} ${against.id}`} className="text-label" isAnswer>
                {t('written.compare.pictures', { before: against.version, after: now.version })}
              </Said>
              <div className="grid gap-4 sm:grid-cols-2">
                {[against, now].map((one) => (
                  <figure key={one.id} className="min-w-0 space-y-2">
                    <Picture area={area} file={{ ...file, id: one.id }} isOfModel />
                    <figcaption className="text-label font-medium">{nameOf(one)}</figcaption>
                  </figure>
                ))}
              </div>
            </>
          ) : (
            <Comparison key={`${id} ${against.id}`} area={area} file={id} other={against.id} level={level} />
          )}
        </>
      ) : (
        <Look key={id} area={area} file={shown} standsIn={standsIn} isText={isText} {...paging} />
      )}
      {!isDecided && data && data.asked.length > 0 && (
        <p className="text-label text-secondary">{t('written.asked', { who: new Intl.ListFormat(language).format([...new Set(data.asked.map(({ role }) => roleName(texts, role)))]) })}</p>
      )}
    </div>
  )
}

type LookProps = Pick<WrittenLookProps, 'area' | 'file' | 'pageShown' | 'goTo' | 'onCounted'>

function Look({ standsIn, isText, ...props }: LookProps & { standsIn: boolean; isText: boolean }) {
  const { t } = useTexts()
  const { area, file } = props
  const word = wordOfType(file.type)
  if (standsIn)
    return (
      <>
        <Notice>{t('written.standsIn')}</Notice>
        <LinesLook area={area} file={file} />
      </>
    )
  if (word === 'picture') return <PictureLook area={area} file={file} />
  if (word === 'excel' || word === 'csv') return <TableLook area={area} file={file} />
  if (word === 'web' || word === 'json' || word === 'xml') return <DataLook area={area} file={file} isText={isText} />
  return word === 'text' ? <LinesLook area={area} file={file} /> : <PagesLook {...props} />
}

/** What a model has drawn (FIL-6). It never stands there without the words that say so. */
function PictureLook({ area, file }: Pick<LookProps, 'area' | 'file'>) {
  const { t, language } = useTexts()
  const { data } = useAnswer('files.get', { params: { area, file: file.id } }, { every: EVERY_LONG_MS })
  const drawn = data?.madeBy?.drawn
  const number = (value: number): string => new Intl.NumberFormat(language).format(value)
  return (
    <figure className="min-w-0 space-y-2">
      <Picture area={area} file={file} isOfModel />
      <figcaption className="text-label break-words">
        <span className="font-medium">{t('written.drawn')}</span>
        {drawn && (
          <span className="block text-secondary">
            {t('written.drawn.about', { model: visible(drawn.model) })} {t('written.drawn.dots', { width: number(drawn.width), height: number(drawn.height) })}
          </span>
        )}
      </figcaption>
    </figure>
  )
}

/** The pages as pictures. Where nobody draws them, the text of the file stands in their place. */
function PagesLook({ area, file, pageShown, goTo, onCounted }: LookProps) {
  const { t } = useTexts()
  const { address } = useConsole()
  const [own, setOwn] = useState(1)
  const [lost, setLost] = useState<number | null>(null)
  const [drawn, setDrawn] = useState<number | null>(null)
  // the program that prints comes back by itself, and then the pages do too
  const { data, error, isLost } = useAnswer('files.pages', { params: { area, file: file.id } }, { every: (last) => (last?.isAway === false ? EVERY_LONG_MS : 30_000), timeoutMs: MOST_WAITED_MS })
  const page = pageShown ?? own
  const isCounted = typeof data?.count === 'number'
  useEffect(() => {
    if (isCounted) onCounted?.()
  }, [isCounted])
  if (!data && !error) return <Waiting label={t('written.pages.comes')} isLost={isLost} />
  const count = data?.count ?? null
  if (count === null)
    return (
      <>
        <p className="text-label text-secondary">{t(data?.isAway === false ? 'written.pages.none' : 'written.pages.away')}</p>
        <LinesLook area={area} file={file} />
      </>
    )
  return (
    <div className="space-y-3">
      <Pager page={page} count={count} goTo={goTo ?? setOwn} />
      {lost === page || page > count ? (
        <p className="text-label text-secondary">{t('written.page.lost')}</p>
      ) : (
        <img
          key={page}
          src={address.base + addressOf('files.page_picture', { area, file: file.id, page })}
          alt={t('written.page.of', { page, count, name: visible(file.name) })}
          onLoad={() => setDrawn(page)}
          onError={() => setLost(page)}
          // the paper of a letter is white, also where the page is dark
          className={`mx-auto max-h-[75vh] max-w-full rounded-lg border bg-white ${drawn === page ? '' : wordOfType(file.type) === 'powerpoint' ? 'aspect-video w-full' : 'aspect-[1/1.414] h-[75vh]'}`}
        />
      )}
      <TextOfFile area={area} file={file} />
    </div>
  )
}

/** For whoever does not see the picture, or wants to copy a word. It is asked for when somebody opens it. */
function TextOfFile({ area, file }: Pick<LookProps, 'area' | 'file'>) {
  const { t } = useTexts()
  const [isOpen, setOpen] = useState(false)
  return (
    <details className="rounded-lg border bg-paper px-3 py-2 text-label" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="min-h-6 cursor-pointer font-medium pointer-coarse:py-3">{t('written.lines')}</summary>
      {isOpen && (
        <div className="mt-2">
          <LinesLook area={area} file={file} />
        </div>
      )}
    </details>
  )
}

function LinesLook({ area, file }: Pick<LookProps, 'area' | 'file'>) {
  const { t } = useTexts()
  const { data, error, isLost } = useAnswer('files.lines', { params: { area, file: file.id } }, { every: EVERY_LONG_MS, timeoutMs: MOST_WAITED_MS })
  if (error && !data) return <p className="text-label text-secondary">{t('written.lines.lost')}</p>
  if (!data) return <Waiting isLost={isLost} />
  if (data.lines.length === 0) return <p className="text-label text-secondary">{t('written.lines.empty')}</p>
  return (
    <div className="space-y-2 text-label">
      {/* it scrolls in its own place, so the keyboard has to reach it */}
      <div role="region" tabIndex={0} aria-label={t('written.lines.of', { name: visible(file.name) })} className="max-h-[75vh] space-y-1.5 overflow-y-auto rounded-lg border border-subtle bg-paper p-3">
        {data.lines.map((line, at) => (
          <p key={at} dir="auto" className="break-words whitespace-pre-wrap">
            {visible(line)}
          </p>
        ))}
      </div>
      {!data.isWhole && <p className="text-secondary">{t('written.lines.cut')}</p>}
    </div>
  )
}
