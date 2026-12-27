/** The one box by which a new person accepts the terms, acceptable use policy and privacy notice, each linked in the sentence. */
import { useTranslation } from 'react-i18next'
import { listFormat } from '../../format'
import type { AcceptedDocument, LegalRequirement } from '@nexgile/platform-client'

const NAMES = {
  terms: 'web.firstRun.terms.terms',
  'acceptable-use': 'web.firstRun.terms.acceptableUse',
  privacy: 'web.firstRun.terms.privacy',
} as const satisfies Record<AcceptedDocument, string>

/** Stands in the sentence where the documents go; no language uses it. */
const PLACE = '\u0000'

export function TermsBox({ documents, checked, onChange, problem, disabled }: {
  documents: readonly LegalRequirement[]
  checked: boolean
  onChange: (checked: boolean) => void
  problem: string | null
  disabled: boolean
}) {
  const { t, i18n } = useTranslation()
  const [before = '', after = ''] = t('web.firstRun.terms.sentence', { documents: PLACE }).split(PLACE)
  const names = documents.map(d => t(NAMES[d.document]))
  let next = 0
  return (
    <div className="flex flex-col gap-1.5">
      <label className="flex cursor-pointer items-start gap-2.5 text-label leading-5">
        <input
          type="checkbox"
          name="terms"
          checked={checked}
          disabled={disabled}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? 'first-run-terms-error' : undefined}
          onChange={event => onChange(event.target.checked)}
          className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        />
        <span>
          {before}
          {listFormat(i18n.language || 'en', { type: 'conjunction' }).formatToParts(names).map((part, index) => {
            if (part.type === 'literal') return part.value
            const document = documents[next++]!
            return (
              <a key={index} href={document.url} target="_blank" rel="noopener noreferrer" className="text-accent underline underline-offset-2">
                {part.value}
              </a>
            )
          })}
          {after}
        </span>
      </label>
      {problem && <p id="first-run-terms-error" className="text-label-sm text-destructive">{problem}</p>}
    </div>
  )
}
