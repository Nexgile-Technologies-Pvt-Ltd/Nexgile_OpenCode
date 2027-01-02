/** A program that an agent has written, and what came out of it (SBX-3), for whoever decides something that rests on it, and for the person of a conversation. */
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { Written } from '../../ui/Written.tsx'

const isWords = (value: unknown): value is string => typeof value === 'string' && value !== ''
const partOf = (value: unknown, name: string): unknown => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[name] : undefined)

/** `question` and `data`: as the Runtime gives them for a source of the kind `code`. */
export function ProgramSeen({ question, data }: { question: unknown; data: unknown }) {
  const { t } = useTexts()
  const [program, printed, errors, files] = [partOf(question, 'program'), partOf(data, 'printed'), partOf(data, 'errors'), partOf(data, 'files')]
  const names = Array.isArray(files) ? files.filter(isWords) : []
  return (
    <div className="space-y-2">
      {isWords(program) && <Lines title={t('inbox.data.program')} text={program} />}
      {isWords(printed) ? <Lines title={t('inbox.data.printed')} text={printed} /> : <p>{t('inbox.data.printedNothing')}</p>}
      {isWords(errors) && <Lines title={t('inbox.data.errors')} text={errors} />}
      {names.length > 0 && (
        <div>
          <p className="font-medium">{t('inbox.data.wrote')}</p>
          <ul>
            {names.map((name) => (
              <li key={name} className="wrap-anywhere">
                <bdi>{visible(name)}</bdi>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

/** Text from outside, line by line as it was written. A page can show several programs, so it is no region of the page. */
export function Lines({ title, text }: { title: string; text: string }) {
  return (
    <div>
      <p className="font-medium">{title}</p>
      <Written title={title} text={text} role="group" />
    </div>
  )
}
