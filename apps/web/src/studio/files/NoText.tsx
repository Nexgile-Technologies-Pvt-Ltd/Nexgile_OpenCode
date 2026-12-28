/**
 * A file of a package that is no text, such as a picture or a Word file in the folder of a skill (LIB-2): how large it is, the picture itself
 * where a browser can show one, and the way to get it out and to put another one in its place.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Download } from 'lucide-react'
import { bytesOfWords, wordsOf } from '@nexgile/agent-spec/files'
import { STUDIO_PROJECT_LIMITS as L } from '@nexgile/platform-client'
import { formatBytes } from '../../format'
import { FOCUS, LINK } from '../changes/parts'
import { saveAs } from '../save-as'

/** By the first bytes, never by the name: these a browser shows, and none of them can hold a program. */
const PICTURES: ReadonlyArray<readonly [type: string, begins: readonly number[], at?: number]> = [
  ['image/png', [0x89, 0x50, 0x4e, 0x47]], ['image/jpeg', [0xff, 0xd8, 0xff]], ['image/gif', [0x47, 0x49, 0x46, 0x38]], ['image/webp', [0x57, 0x45, 0x42, 0x50], 8],
]
export const pictureType = (bytes: Uint8Array): string | null => PICTURES.find(([, begins, at = 0]) => begins.every((byte, index) => bytes[at + index] === byte))?.[0] ?? null

const BUTTON = `inline-flex min-h-8 items-center gap-1.5 self-start rounded-lg border border-border bg-raised px-2.5 text-label-sm font-medium hover:border-accent hover:bg-accent-tint ${FOCUS}`

/** Gets the file out, and puts another one in its place. `accept`: the endings that a person sees first. `words`: what `wordsOf` makes of the bytes. */
export function InAndOut({ path, words, accept, onReplace }: { path: string; words: string; accept?: string; onReplace?(words: string): void }) {
  const { t } = useTranslation()
  const picker = useRef<HTMLInputElement>(null)
  const [tooLarge, setTooLarge] = useState<string | null>(null)
  const put = async (file: File | undefined) => {
    if (!file) return
    setTooLarge(file.size > L.fileBytes ? file.name : null)
    if (file.size <= L.fileBytes) onReplace?.(wordsOf(new Uint8Array(await file.arrayBuffer())))
  }
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <button type="button" onClick={() => saveAs(new Blob([bytesOfWords(words) as BlobPart]), path.split('/').at(-1)!)} className={BUTTON} data-download-file=""><Download aria-hidden="true" className="size-4" />{t('studio.file.download')}</button>
        {onReplace && (
          <>
            <input ref={picker} type="file" accept={accept} onChange={({ target }) => { const [file] = target.files ?? []; target.value = ''; void put(file) }} hidden tabIndex={-1} />
            <button type="button" onClick={() => picker.current?.click()} className={`${LINK} rounded-sm ${FOCUS}`} data-replace-file="">{t('studio.file.replace')}</button>
          </>
        )}
      </div>
      <p role="alert" className="text-label-sm text-destructive empty:hidden">{tooLarge !== null && t('studio.file.tooLarge', { file: tooLarge, size: formatBytes(L.fileBytes) })}</p>
    </>
  )
}

/** `words`: what `wordsOf` makes of the bytes. */
export function NoText({ path, words, id, onReplace }: { path: string; words: string; id?: string; onReplace?(words: string): void }) {
  const { t } = useTranslation()
  const bytes = useMemo(() => bytesOfWords(words), [words])
  const type = pictureType(bytes)
  // Made after the page is drawn and given back with it, so that no picture stays in the memory of the browser.
  const [address, setAddress] = useState<string | null>(null)
  useEffect(() => {
    if (type === null) return setAddress(null)
    const made = URL.createObjectURL(new Blob([bytes as BlobPart], { type }))
    setAddress(made)
    return () => URL.revokeObjectURL(made)
  }, [bytes, type])
  return (
    <div id={id} className="flex min-w-0 flex-col gap-3 p-4" data-no-text={bytes.byteLength}>
      <p className="text-label text-secondary">{t('studio.file.noText', { size: formatBytes(bytes.byteLength) })}</p>
      {address !== null && <img src={address} alt={t('studio.file.picture', { file: path })} className="max-h-80 max-w-full self-start rounded-md border border-border bg-raised object-contain" data-picture={type} />}
      <InAndOut path={path} words={words} onReplace={onReplace} />
    </div>
  )
}

/** Both sides of a change where one of them is no text. A side that is not there is undefined. */
export function BothFiles({ path, before, after }: { path: string; before: string | undefined; after: string | undefined }) {
  const { t } = useTranslation()
  return (
    <div className="grid min-w-0 gap-4 min-[50rem]:grid-cols-2" data-both-files={path}>
      {([['before', before, t('studio.file.before')], ['after', after, t('studio.file.after')]] as const).map(([side, words, name]) => words !== undefined && (
        <section key={side} aria-label={name} className="min-w-0 rounded-lg border border-border">
          <h3 className="border-b border-border bg-sunken px-4 py-1.5 text-label-sm font-semibold">{name}</h3>
          <NoText path={path} words={words} />
        </section>
      ))}
    </div>
  )
}
