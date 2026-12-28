/** What a test has found, question by question, so that whoever repairs something knows where to look: the network, the certificate, the account or its rights. */
import type { Answer } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill, type PillTone } from '../../ui/Pill.tsx'

export type Tested = Answer<'connections.try'>
type Step = Tested['steps'][number]

const QUESTIONS: Readonly<Record<string, TextKey>> = {
  reached: 'database.test.reached',
  certificate: 'database.test.certificate',
  sign_in: 'database.test.sign_in',
  can_read: 'database.test.can_read',
  no_write: 'database.test.no_write',
}
const ANSWERS = {
  yes: { tone: 'good', words: 'connections.test.answer.yes' },
  no: { tone: 'bad', words: 'connections.test.answer.no' },
  not_tested: { tone: 'none', words: 'connections.test.answer.notTested' },
} as const satisfies Record<Step['state'], { tone: PillTone; words: TextKey }>

export function TestSteps({ test: { steps, version, warnings, message, ok } }: { test: Tested }) {
  const { t } = useTexts()
  const more = ({ question, state, ms, count, code, message: said }: Step) => {
    if (state === 'yes' && ms !== undefined) return t('database.test.after', { count: ms })
    if (state === 'yes' && count !== undefined) return t('database.test.tables', { count })
    if (state === 'yes' && question === 'sign_in' && version !== null) return visible(version)
    // what is left says it in the words of the Runtime, which speaks English
    return state === 'no' || code !== undefined ? <span lang="en">{visible(said)}</span> : question === 'certificate' && state === 'not_tested' && steps[0]?.state === 'yes' ? t('database.test.open') : null
  }
  return (
    <div className="space-y-3 text-label">
      {steps.length > 0 && (
        <dl aria-label={t('database.test.what')} className="divide-y divide-subtle rounded-lg border border-subtle px-3">
          {steps.map((step) => (
            <div key={step.question} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2">
              <dt className="min-w-0 basis-56 font-medium break-words">{Object.hasOwn(QUESTIONS, step.question) ? t(QUESTIONS[step.question]!) : visible(step.question)}</dt>
              <dd className="min-w-0 flex-1 basis-64 wrap-anywhere">
                <Pill tone={ANSWERS[step.state].tone}>{t(ANSWERS[step.state].words)}</Pill> {more(step)}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {steps.length === 0 && !ok && (
        <p lang="en" className="wrap-anywhere">
          {visible(message ?? '')}
        </p>
      )}
      {warnings.length > 0 && (
        <ul lang="en" className="list-disc space-y-1 ps-5 wrap-anywhere">
          {warnings.map((one) => (
            <li key={one}>{visible(one)}</li>
          ))}
        </ul>
      )}
    </div>
  )
}
