/** What the card and the question say about settings that are kept in code: each kind with its title, and the names of its settings. */
import { useTranslation } from 'react-i18next'
import { formatList, formatNumber } from '../../format'
import { NAMES_SHOWN, titleIn, type KeptKind } from './model'

const BADGE = 'inline-flex w-fit shrink-0 items-center rounded-full bg-accent-tint px-2.5 py-0.5 text-caption font-medium text-accent'

export function ManagedByCode() {
  const { t } = useTranslation()
  return <span className={BADGE} data-managed-by-code="">{t('web.settings.keptInCode.badge')}</span>
}

function Names({ names }: { names: readonly string[] }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  if (names.length === 0) return null
  if (names.length <= NAMES_SHOWN) return <p className="text-label-sm text-secondary wrap-anywhere" dir="auto">{formatList(names, { locale })}</p>
  return (
    <details className="text-label-sm text-secondary" data-kept-names={names.length}>
      <summary className="cursor-pointer rounded-sm wrap-anywhere focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
        {t('web.settings.keptInCode.more', { names: names.slice(0, NAMES_SHOWN).join(', '), count: names.length - NAMES_SHOWN, number: formatNumber(names.length - NAMES_SHOWN, { locale }) })}
      </summary>
      <ul className="mt-1 flex max-h-40 flex-col gap-0.5 overflow-y-auto ps-4">
        {names.slice(NAMES_SHOWN).map((name, i) => <li key={`${i} ${name}`} dir="auto" className="wrap-anywhere">{name}</li>)}
      </ul>
    </details>
  )
}

export function KeptKinds({ kinds, personal }: { kinds: readonly KeptKind[]; personal: boolean }) {
  const { t } = useTranslation()
  return (
    <ul className="flex min-w-0 flex-col gap-2">
      {kinds.map(({ kind, title, names }) => (
        <li key={kind} className="flex min-w-0 flex-col gap-0.5" data-kept-kind={kind}>
          <span lang="en" className="text-label font-medium wrap-anywhere">{titleIn(title, personal, t('web.settings.keptInCode.yourSpace', { lng: 'en' }))}</span>
          <Names names={names} />
        </li>
      ))}
    </ul>
  )
}
