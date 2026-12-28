/**
 * A value or a text can have the number of a file in it that a person gave with an answer. The number is what a system gets, and a person
 * opens the file. The Runtime says whether this person may have it. When not, or when there is no such file, the number stands there alone.
 */
import { useId, useState, type ReactNode } from 'react'
import { addressOf } from '../../api/client.ts'
import { recognisedText } from '../../files/words.ts'
import { withLateTexts } from '../../i18n/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { sizeOf } from '../../ui/FormField.tsx'
import { visible } from '../../ui/outside.ts'
import { aboutFile, type Approval, fromWhom } from '../words.ts'

const NUMBER = /\bfile-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/g
/** Of one text. Whoever writes a thousand of them wants a thousand questions to the Runtime. */
const MOST = 10
/** What a file is does not change. */
const EVERY_MS = 600_000

export const filesIn = (text: string): string[] => [...new Set(text.match(NUMBER))].slice(0, MOST)

export function GivenFiles({ text }: { text: string }) {
  const place = usePlace()
  return place.kind === 'area' && filesIn(text).map((id) => <GivenFile key={id} area={place.area} id={id} />)
}

/** Loaded when somebody looks at the pages of a file: most decisions are made without. */
const PAGES = { path: 'inbox/pages-of-file', load: async () => (await withLateTexts(import('./PagesOfFile.tsx'), 'paper')).PagesOfFile }

/** What an action would be done with, to be found on the pages of a scan. */
export type DoneWith = Pick<Approval, 'input' | 'inputFields'>

/** A chart or a table that an agent has made is shown at once: what it says is why somebody looks. */
const MADE = { path: 'files/made', load: async () => (await withLateTexts(import('../../files/MadeFile.tsx'), 'made')).MadeLook }

/** What a step or an agent has written: its pages, its versions, and what is different between them. */
const WRITTEN = { path: 'inbox/written-file', load: async () => (await withLateTexts(import('../../files/WrittenLook.tsx'), 'made', 'paper', 'written')).WrittenLook }

/** The files with which a run began, for whoever decides about an action of it. Without `action`, nobody looks at pages here. */
export function FilesBehind({ area, files, agents, action }: { area: string; files: Approval['files']; /** Their titles, where the page knows them. */ agents?: Approval['names']['agents']; action?: DoneWith }) {
  return (
    files.length > 0 && (
      <ul className="space-y-2">
        {files.map((file) => (
          <li key={file.id}>
            <FileBehind area={area} file={file} {...(agents && { agents })} {...(action && { action })} />
          </li>
        ))}
      </ul>
    )
  )
}

function FileBehind({ area, file, agents, action }: { area: string; file: Approval['files'][number]; agents?: Approval['names']['agents']; action?: DoneWith }) {
  const texts = useTexts()
  const isWritten = file.version !== null
  // what is done with a file that was written is why somebody looks: it is there at once
  const [isOpen, setOpen] = useState(isWritten && action !== undefined && isIn(action.input, file.id))
  const read = recognisedText(texts, file)
  return (
    <>
      <FileLink area={area} file={file} />
      <p className="text-label break-words text-secondary">{aboutFile(texts, file, agents)}</p>
      {file.madeBy !== null && !isWritten && <OpenPage page={MADE} area={area} file={file} />}
      {read && <p className="text-label break-words text-secondary">{read}</p>}
      {(isWritten || (action && file.madeBy === null && file.hasPictures)) && (
        <Shown name={file.name} isOpen={isOpen} setOpen={setOpen}>
          {isWritten ? <OpenPage page={WRITTEN} area={area} file={file} isDecided={action !== undefined} /> : action && <OpenPage page={PAGES} area={area} file={file} action={action} />}
        </Shown>
      )}
    </>
  )
}

/** A button, and what it shows. */
function Shown({ name, isOpen, setOpen, children }: { /** Of the file. */ name: string; isOpen: boolean; setOpen(to: boolean): void; children: ReactNode }) {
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

/** Its number stands somewhere in the value. */
const isIn = (value: unknown, id: string): boolean => (typeof value === 'string' ? value.includes(id) : typeof value === 'object' && value !== null && Object.values(value).some((one) => isIn(one, id)))

/** Its name, or other words that say what a press does: it saves the file. */
export function FileLink({ area, file: { id, name }, children }: { area: string; file: { id: string; name: string }; children?: ReactNode }) {
  const { address } = useConsole()
  return (
    // a page of its own: when the file is lost, the page that says so does not take the place of a half-written answer
    <a href={address.base + addressOf('files.content', { area, file: id })} target="_blank" rel="noopener" className="inline-flex min-h-6 items-center break-all underline underline-offset-2 pointer-coarse:min-h-11">
      {children ?? <bdi>{visible(name)}</bdi>}
    </a>
  )
}

function GivenFile({ area, id }: { area: string; id: string }) {
  const { t, language } = useTexts()
  const params = { area, file: id }
  const { data: file } = useAnswer('files.get', { params }, { every: EVERY_MS })
  const [isOpen, setOpen] = useState(false)
  if (!file) return null
  const about = (
    <p className="break-words">
      <FileLink area={area} file={file} />{' '}
      <span className="text-secondary">{file.madeBy === null ? t('inbox.file.about', { size: sizeOf(language, file.size), who: visible(file.givenBy ?? '') || t('inbox.somebody') }) : `(${sizeOf(language, file.size)}, ${fromWhom({ t }, { ...file, version: file.written?.version ?? null })})`}</span>
    </p>
  )
  if (file.written === null) return about
  // whoever is asked whether a letter is right reads it here, without saving it
  return (
    <div>
      {about}
      <Shown name={file.name} isOpen={isOpen} setOpen={setOpen}>
        <OpenPage page={WRITTEN} area={area} file={file} />
      </Shown>
    </div>
  )
}
