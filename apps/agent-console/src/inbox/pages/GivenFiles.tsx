/**
 * A value or a text can have the number of a file in it that a person gave with an answer. The number is what a system gets, and a person
 * opens the file. The Runtime says whether this person may have it. When not, or when there is no such file, the number stands there alone.
 */
import { useId, useState, type ReactNode } from 'react'
import { addressOf } from '../../api/client.ts'
import { withLateTexts } from '../../i18n/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { sizeOf } from '../../ui/size.ts'
import { visible } from '../../ui/outside.ts'
import { fromWhom } from '../file-words.ts'

const NUMBER = /\bfile-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/g
/** Of one text. Whoever writes a thousand of them wants a thousand questions to the Runtime. */
const MOST = 10
/** What a file is does not change. */
const EVERY_MS = 600_000

export const filesIn = (text: string): string[] => [...new Set(text.match(NUMBER))].slice(0, MOST)

/** The text, and in place of each number of a file what `name` says. */
export function byName(text: string, name: (id: string, at: number) => ReactNode): ReactNode[] {
  const shown: ReactNode[] = []
  let end = 0
  for (const { 0: id, index } of text.matchAll(NUMBER)) {
    shown.push(text.slice(end, index), name(id, index))
    end = index + id.length
  }
  return [...shown, text.slice(end)]
}

/** Whoever gave the file chose its name, so it does not look like the words around it. */
export const FileName = ({ name }: { name: string }) => <bdi className="font-semibold wrap-anywhere">{visible(name)}</bdi>

/** The area of this page: of whoever runs the agents, and also of an employee, who answers on the page for employees. */
function useArea(): string | null {
  const place = usePlace()
  return (place.kind === 'area' || place.kind === 'work') && place.area !== '' ? place.area : null
}

/** The name of a file, for whoever may have it. For everybody else its number. */
export const nameOfFile = (id: string): ReactNode => <NameOfFile id={id} />
function NameOfFile({ id }: { id: string }) {
  const area = useArea()
  return area === null ? id : <NameInArea area={area} id={id} />
}
function NameInArea({ area, id }: { area: string; id: string }) {
  const { data: file } = useAnswer('files.get', { params: { area, file: id } }, { every: EVERY_MS })
  return file ? <FileName name={file.name} /> : id
}

/** `hasPages`: whoever is asked about a scan reads it here, and corrects a word that was read wrongly. */
export function GivenFiles({ text, hasPages = false }: { text: string; hasPages?: boolean }) {
  const area = useArea()
  return area !== null && filesIn(text).map((id) => <GivenFile key={id} area={area} id={id} hasPages={hasPages} />)
}

/** Loaded when somebody looks at the pages of a file: most decisions are made without. */
export const PAGES = { path: 'inbox/pages-of-file', load: async () => (await withLateTexts(import('./PagesOfFile.tsx'), 'paper')).PagesOfFile }
/** Of a question, which stands right below the title of the page: no values are looked for on the pages. */
const NOTHING_DONE = { input: {}, inputFields: { titles: {}, forms: {} } }

/** What a step or an agent has written: its pages, its versions, and what is different between them. */
export const WRITTEN = { path: 'inbox/written-file', load: async () => (await withLateTexts(import('../../files/WrittenLook.tsx'), 'files', 'inbox.files', 'made', 'paper', 'written')).WrittenLook }

/** A button, and what it shows. */
export function Shown({ name, isOpen, setOpen, children }: { /** Of the file. */ name: string; isOpen: boolean; setOpen(to: boolean): void; children: ReactNode }) {
  const { t } = useTexts()
  const id = useId()
  return (
    <>
      <Button className="mt-2" aria-expanded={isOpen} aria-controls={id} aria-label={t(isOpen ? 'files.pages.hide.of' : 'files.pages.show.of', { name: visible(name) })} onClick={() => setOpen(!isOpen)}>
        {t(isOpen ? 'files.pages.hide' : 'files.pages.show')}
      </Button>
      <div id={id} className="mt-3 rounded-lg border bg-sunken p-3 empty:hidden">
        {isOpen && children}
      </div>
    </>
  )
}

/** Its name, or other words that say what a press does: it saves the file. One that lies in another system is not saved from here. */
export function FileLink({ area, file: { id, name, linked }, children }: { area: string; file: { id: string; name: string; linked?: { place: string; stays: boolean } | null }; children?: ReactNode }) {
  const { address, texts: { t } } = useConsole()
  if (linked?.stays) return <>{!children && <FileName name={name} />} <span className="text-secondary">{t('files.stays', { place: visible(linked.place) })}</span></>
  return (
    // a page of its own: when the file is lost, the page that says so does not take the place of a half-written answer
    <a href={address.base + addressOf('files.content', { area, file: id })} target="_blank" rel="noopener" className="inline-flex min-h-6 items-center wrap-anywhere underline underline-offset-2 pointer-coarse:min-h-11">
      {children ?? <bdi>{visible(name)}</bdi>}
    </a>
  )
}

function GivenFile({ area, id, hasPages }: { area: string; id: string; hasPages: boolean }) {
  const { t, language } = useTexts()
  const params = { area, file: id }
  const { data: file } = useAnswer('files.get', { params }, { every: EVERY_MS })
  const [isOpen, setOpen] = useState(false)
  if (!file) return null
  const about = (
    <p className="break-words">
      {file.isShut ? <FileName name={file.name} /> : <FileLink area={area} file={file} />}{' '}
      <span className="text-secondary">{file.madeBy === null ? t('inbox.file.about', { size: sizeOf(language, file.size), who: visible(file.givenBy ?? '') || t('inbox.somebody') }) : `(${sizeOf(language, file.size)}, ${fromWhom({ t }, { ...file, version: file.written?.version ?? null })})`}</span>
    </p>
  )
  if (file.isShut) return <div>{about}<p className="text-secondary">{t('files.shut')}</p></div>
  if (file.written === null && !(hasPages && file.madeBy === null && file.hasPictures)) return about
  // whoever is asked whether a letter is right reads it here, without saving it
  return (
    <div>
      {about}
      <Shown name={file.name} isOpen={isOpen} setOpen={setOpen}>
        {file.written ? <OpenPage page={WRITTEN} area={area} file={file} /> : <OpenPage page={PAGES} area={area} file={file} action={NOTHING_DONE} level="h2" />}
      </Shown>
    </div>
  )
}
