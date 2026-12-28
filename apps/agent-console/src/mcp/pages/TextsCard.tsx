/** The texts and the prompts of a server: what they are, and which ones an agent may read and use. */
import { useId, type ReactNode } from 'react'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { Switch } from '../../ui/Switch.tsx'
import { goneOf, type Kind, kindOfText } from '../words.ts'
import { GoneRow, type OfferProps, PackageButton, Unusable } from './ToolsCard.tsx'

const COLUMNS = { yes: 'sm:grid sm:grid-cols-[2.25rem_minmax(0,1fr)_minmax(0,1fr)] sm:gap-x-3', no: 'sm:grid sm:grid-cols-2 sm:gap-x-3' } as const

/** More than these stand in a part that scrolls by itself. */
const FEW = 12

export function TextsCard({ offer, chosen, onTurn, onPackage }: OfferProps) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  if (offer === null) return null
  const rows = [
    ...offer.texts.map((one) => ({ kind: 'texts' as const, name: one.address, title: one.name, address: one.address, what: kindOfText(texts, one), description: one.description, problem: one.problem })),
    ...offer.prompts.map((one) => ({ kind: 'prompts' as const, name: one.name, title: one.title ?? one.name, address: null, what: t('mcp.kind.prompt', { count: one.values.length }), description: one.description, problem: null })),
  ]
  const gone = chosen ? [['texts', offer.texts.map(({ address }) => address)] as const, ['prompts', offer.prompts.map(({ name }) => name)] as const].flatMap(([kind, there]) => goneOf(chosen[kind], there).map((name) => ({ kind, name }))) : []
  const columns = COLUMNS[onTurn ? 'yes' : 'no']
  return (
    <section aria-labelledby={`${id}-title`} className="min-w-0 rounded-lg border bg-paper p-4">
      <h2 id={`${id}-title`} className="mb-2 text-label-lg font-semibold">
        {t('mcp.texts')}
      </h2>
      {rows.length + gone.length === 0 ? (
        <p className="text-label">{t('mcp.texts.none')}</p>
      ) : (
        <>
          <div aria-hidden className={`hidden border-b border-subtle pb-2 text-label text-secondary ${columns}`}>
            {onTurn && <span />}
            <span>{t('mcp.texts.name')}</span>
            <span>{t('mcp.texts.kind')}</span>
          </div>
          <ul aria-labelledby={`${id}-title`} className={`divide-y divide-subtle ${rows.length > FEW ? 'max-h-[32rem] overflow-y-auto overscroll-contain' : ''}`}>
            {gone.map(({ kind, name }) => (
              <GoneRow key={`gone ${kind} ${name}`} kind={kind} name={name} onTurn={onTurn} columns={columns} />
            ))}
            {rows.map((row) => (
              <Row key={`${row.kind} ${row.name}`} {...row} columns={columns} isOn={chosen === null ? null : chosen[row.kind].includes(row.name)} onTurn={onTurn} onPackage={onPackage} />
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

interface RowProps extends Pick<OfferProps, 'onTurn' | 'onPackage'> {
  kind: Exclude<Kind, 'tools'>
  name: string
  title: string
  /** Beside the name, where that alone does not say which text it is. */
  address: string | null
  what: string
  description: string | null
  problem: string | null
  isOn: boolean | null
  columns: string
}

function Row({ kind, name, title, address, what, description, problem, isOn, onTurn, onPackage, columns }: RowProps): ReactNode {
  const { t } = useTexts()
  const id = useId()
  return (
    <li className={`py-3 ${columns}`}>
      <label className={`flex min-w-0 items-start gap-3 sm:contents ${onTurn ? 'cursor-pointer' : ''}`}>
        {onTurn && <Switch isOn={isOn ?? false} disabled={problem !== null && !isOn} aria-describedby={`${id}-what`} onTurn={(next) => onTurn(kind, [name], next)} className="mt-0.5" />}
        <span className="min-w-0 wrap-anywhere">
          <span className="block font-medium">{visible(title)}</span>
          {address !== null && address !== title && (
            <span dir="ltr" className="block text-label text-secondary">
              {visible(address)}
            </span>
          )}
        </span>
      </label>
      <div className={`min-w-0 text-label ${onTurn ? 'max-sm:ms-12' : ''}`}>
        <div id={`${id}-what`}>
          <p>{what}</p>
          {description && <p className="line-clamp-3 text-label text-secondary wrap-anywhere">{visible(description)}</p>}
          {problem !== null && <Unusable problem={problem} />}
        </div>
        {!onTurn && isOn !== null && <p className="text-label font-medium">{t(isOn ? 'mcp.isAllowed' : 'mcp.isNotAllowed')}</p>}
        {onPackage && problem === null && <PackageButton name={title} onClick={() => onPackage(kind, name)} />}
      </div>
    </li>
  )
}
