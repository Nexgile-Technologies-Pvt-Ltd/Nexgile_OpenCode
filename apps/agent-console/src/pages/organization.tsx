/** What of the content rules of an area comes from the rules of the whole organisation (SAF-1), which no area makes looser. */
import { useTexts } from '../state/console.tsx'
import { visible } from '../ui/outside.ts'
import { type Content, type Kind, kindsInWords } from './kinds.ts'

/** So many entries are named. */
const MOST = 20

/** The lines that are as they are because the organisation asks for it, such as `places.input.email`. */
export type FromOrganization = ReadonlySet<string>
export const fromOf = ({ organization }: Pick<Content, 'organization'>): FromOrganization => new Set(organization?.from)

/** Beside a line that the area cannot make looser. */
export function OfOrganization() {
  const { t } = useTexts()
  return <span className="inline-block rounded-full border border-control px-2 py-0.5 text-label font-normal whitespace-nowrap text-secondary">{t('content.organization.mark')}</span>
}

/** Above the lines: whose rules hold here beside those of the area, and what the area says in vain. */
export function OrganizationNote({ organization }: Pick<Content, 'organization'>) {
  const texts = useTexts()
  const { t, language } = texts
  if (organization === null) return null
  const { name, number, leftOut } = organization
  const named = new Intl.ListFormat(language, { type: 'unit', style: 'long' }).format(leftOut.readable.slice(0, MOST).map(visible))
  const entries = leftOut.readable.length > MOST ? t('content.organization.readable.more', { entries: named, count: leftOut.readable.length - MOST }) : named
  return (
    <div className="mb-4 space-y-1 rounded-lg border bg-paper px-4 py-3">
      <p className="font-medium break-words">{t('content.organization', { name: visible(name), number })}</p>
      <p className="text-secondary">
        <OfOrganization /> {t('content.organization.about')}
      </p>
      {leftOut.readable.length > 0 && <p className="break-words text-secondary">{t('content.organization.readable', { entries, count: leftOut.readable.length })}</p>}
      {leftOut.shownToPeople.length > 0 && <p className="text-secondary">{t('content.organization.shown', { kinds: kindsInWords(texts, leftOut.shownToPeople) })}</p>}
    </div>
  )
}
