/** The other way to hand in a file: where it lies in a system that the area knows. A large one stays there, and the Runtime reads only the parts of it that somebody needs. */
import { type SyntheticEvent, useEffect, useId, useRef, useState } from 'react'
import { ApiError, type Answer, Unreachable } from '../api/client.ts'
import type { NamedClass } from '../classes/words.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { useConsole, useTexts } from '../state/console.tsx'
import { Button } from '../ui/Button.tsx'
import { FIELD } from '../ui/field.ts'
import { visible } from '../ui/outside.ts'

export type LinkedFile = Answer<'files.link'>

interface LinkToFileProps {
  area: string
  links: ReadonlyArray<{ place: string; title: string }>
  /** The name of the field. */
  of: string
  isOff: boolean
  /** The person has pressed its button, which is gone now: the keyboard goes to the first thing that they say. */
  isAsked: boolean
  /** What the person says of the class of the file, where the area has classes. */
  classOf(): NamedClass['id'] | undefined
  onTaken(file: LinkedFile): void
}

/** The other system is asked meanwhile, and a slow one once more. */
const ANSWER_MS = 90_000
/** From where the person took a file last, by its area. */
const last = new Map<string, string>()

export function LinkToFile({ area, links, of, isOff, isAsked, classOf, onTaken }: LinkToFileProps) {
  const { t } = useTexts()
  const { client, voice } = useConsole()
  const id = useId()
  const field = useRef<HTMLInputElement>(null)
  const first = useRef<HTMLSelectElement>(null)
  const [place, setPlace] = useState(() => links.find((one) => one.place === last.get(area))?.place ?? links[0]!.place)
  const [path, setPath] = useState('')
  const [isAsking, setAsking] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    // its code came over a slow line, and they went on in another field meanwhile
    if (!isAsked || document.activeElement?.matches('input, textarea, select')) return
    ;(links.length > 1 ? first.current : field.current)?.focus()
  }, [])
  const wrong = (text: string): void => {
    setProblem(text)
    voice.say(text)
    field.current?.focus()
  }
  const take = async (): Promise<void> => {
    if (isAsking) return
    const at = path.trim()
    if (at === '') return wrong(t('sending.link.empty'))
    setAsking(true)
    setProblem(null)
    last.set(area, place)
    try {
      const file = await client('files.link', { params: { area }, body: { place, path: at, ...(classOf() && { class: classOf()! }) } }, { timeoutMs: ANSWER_MS })
      setPath('')
      onTaken(file)
    } catch (error) {
      if (!(error instanceof ApiError || error instanceof Unreachable)) throw error
      wrong(whyNot(t, error))
    } finally {
      setAsking(false)
    }
  }
  // it stands in the form of the start, and one form cannot stand in another
  const go = (event: SyntheticEvent): void => {
    event.preventDefault()
    void take()
  }
  const title = links.find((one) => one.place === place)?.title ?? ''
  return (
    <div role="group" aria-labelledby={`${id}-title`} className="mt-2 rounded-lg border bg-sunken px-4 py-3">
      <p id={`${id}-title`} className="mb-2 font-semibold">
        {t('sending.link.title')} <span className="sr-only">{of}</span>
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="block min-w-0 flex-1 basis-40">
          <span className="mb-1 block text-label font-medium">{t('sending.link.place')}</span>
          <select ref={first} value={place} disabled={isOff || isAsking} onChange={({ target }) => setPlace(target.value)} className={FIELD}>
            {links.map((one) => (
              <option key={one.place} value={one.place}>
                {visible(one.title)}
              </option>
            ))}
          </select>
        </label>
        <label className="block min-w-0 flex-[2] basis-56">
          <span className="mb-1 block text-label font-medium">{t('sending.link.path')}</span>
          <input
            ref={field}
            type="text"
            enterKeyHint="go"
            value={path}
            readOnly={isOff || isAsking}
            autoComplete="off"
            spellCheck={false}
            maxLength={2000}
            aria-describedby={[problem && `${id}-problem`, `${id}-hint`].filter(Boolean).join(' ')}
            aria-invalid={problem !== null}
            onChange={({ target }) => setPath(target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) go(event)
            }}
            className={FIELD}
          />
        </label>
        <Button aria-label={t('sending.link.take.of', { place: visible(title) })} disabled={isOff} aria-disabled={isAsking} onClick={go}>
          {t(isAsking ? 'sending.link.takes' : 'sending.link.take')}
        </Button>
      </div>
      {problem && (
        <p id={`${id}-problem`} className="mt-1 text-label font-medium break-words text-destructive">
          {problem}
        </p>
      )}
      <p id={`${id}-hint`} className="mt-1 text-label break-words text-secondary">
        {t('sending.link.hint')}
      </p>
    </div>
  )
}

const WHY: Readonly<Record<string, TextKey>> = {
  link_not_there: 'sending.link.why.notThere', link_not_below: 'sending.link.why.notBelow', link_wrong_place: 'sending.link.why.wrongPlace', place_unknown: 'sending.link.why.wrongPlace', link_not_a_file: 'sending.link.why.notAFile',
  link_not_one: 'sending.link.why.notOne', link_only_whole: 'sending.link.why.onlyWhole', link_no_version: 'sending.link.why.noVersion', link_virus: 'sending.link.why.virus', link_not_allowed: 'sending.link.why.notAllowed',
  link_no_sign_in: 'sending.link.why.noSignIn', link_away: 'sending.link.why.away', link_not_looked_at: 'sending.link.why.notLookedAt', file_too_large: 'sending.problem.tooLarge.link', file_empty: 'sending.problem.empty',
  file_name: 'sending.problem.name', too_many_files: 'sending.problem.tooMany', area_full: 'sending.problem.full', runtime_full: 'sending.problem.runtimeFull',
}
const whyNot = (t: Texts['t'], error: ApiError | Unreachable): string => t((error instanceof ApiError && error.reason !== null && Object.hasOwn(WHY, error.reason) && WHY[error.reason]) || 'sending.link.why.other')
