/**
 * A value or a text can have the number of a file in it that a person gave with an answer. The number is what a system gets, and a person
 * opens the file. The Runtime says whether this person may have it. When not, or when there is no such file, the number stands there alone.
 */
import { addressOf } from '../../api/client.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { sizeOf } from '../../ui/FormField.tsx'
import { visible } from '../../ui/outside.ts'
import { aboutFile, type Approval } from '../words.ts'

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

/** The files with which a run began, for whoever decides about an action of it. */
export function FilesBehind({ area, files }: { area: string; files: Approval['files'] }) {
  const texts = useTexts()
  return (
    files.length > 0 && (
      <ul className="space-y-2">
        {files.map((file) => (
          <li key={file.id}>
            <FileLink area={area} file={file} />
            <p className="text-label break-words text-secondary">{aboutFile(texts, file)}</p>
          </li>
        ))}
      </ul>
    )
  )
}

/** Its name, and a press saves it. */
export function FileLink({ area, file: { id, name } }: { area: string; file: { id: string; name: string } }) {
  const { address } = useConsole()
  return (
    // a page of its own: when the file is lost, the page that says so does not take the place of a half-written answer
    <a href={address.base + addressOf('files.content', { area, file: id })} target="_blank" rel="noopener" className="inline-flex min-h-6 items-center break-all underline underline-offset-2 pointer-coarse:min-h-11">
      <bdi>{visible(name)}</bdi>
    </a>
  )
}

function GivenFile({ area, id }: { area: string; id: string }) {
  const { t, language } = useTexts()
  const params = { area, file: id }
  const { data: file } = useAnswer('files.get', { params }, { every: EVERY_MS })
  if (!file) return null
  return (
    <p className="break-words">
      <FileLink area={area} file={file} />{' '}
      <span className="text-secondary">{t('inbox.file.about', { size: sizeOf(language, file.size), who: visible(file.givenBy ?? '') || t('inbox.somebody') })}</span>
    </p>
  )
}
