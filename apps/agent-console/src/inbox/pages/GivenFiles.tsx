/**
 * A value or a text can have the number of a file in it that a person gave with an answer. The number is what a system gets, and a person
 * opens the file. The Runtime says whether this person may have it. When not, or when there is no such file, the number stands there alone.
 */
import { addressOf } from '../../api/client.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { sizeOf } from '../../ui/FormField.tsx'
import { visible } from '../../ui/outside.ts'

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

function GivenFile({ area, id }: { area: string; id: string }) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  const params = { area, file: id }
  const { data: file } = useAnswer('files.get', { params }, { every: EVERY_MS })
  if (!file) return null
  return (
    <p className="break-words">
      {/* a page of its own: when the file is lost, the page that says so does not take the place of a half-written answer */}
      <a href={address.base + addressOf('files.content', params)} target="_blank" rel="noopener" className="underline underline-offset-2">
        <bdi>{visible(file.name)}</bdi>
      </a>{' '}
      <span className="text-secondary">{t('inbox.file.about', { size: sizeOf(language, file.size), who: visible(file.givenBy ?? '') || t('inbox.somebody') })}</span>
    </p>
  )
}
