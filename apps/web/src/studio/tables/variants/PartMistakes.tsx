/** What is wrong with the variants themselves (STP-2): a name, a value that two of them have, the field that chooses. And where else something needs a repair. */
import { useTranslation } from 'react-i18next'
import type { TableDraft, VariantMistake } from '@nexgile/agent-spec/tables'
import { ShellLink } from '../../../shell/ShellLink'
import { FOCUS, LINK } from '../../changes/parts'
import type { Part } from './edits'
import { partWords } from './words'

const ACTION = `rounded-sm text-start font-medium text-accent underline-offset-2 hover:underline ${FOCUS}`
const MOST_SHOWN = 10

export interface PartMistakesProps {
  draft: TableDraft
  part: Part
  mistakes: readonly VariantMistake[]
  /** What is wrong in each part, by its id. The basis is ''. */
  wrong: Readonly<Record<string, readonly unknown[] | undefined>>
  mayEdit: boolean
  hrefOf(part: Part): string
  onChoice(): void
  onEdit(variant: string): void
}

export function PartMistakes({ draft, part, mistakes, wrong, mayEdit, hrefOf, onChoice, onEdit }: PartMistakesProps) {
  const { t } = useTranslation()
  const here = mistakes.filter(({ variant }) => variant === part)
  const others = Object.entries(wrong).filter(([one, all]) => one !== (part ?? '') && (all?.length ?? 0) > 0)
  if (here.length === 0 && others.length === 0) return null
  return (
    <div className="flex min-w-0 flex-col gap-2.5" data-part-mistakes={here.length} data-wrong-elsewhere={others.length}>
      {here.map(({ variant, about, message }, index) => (
        <div key={index} className="flex min-w-0 flex-col items-start gap-1" data-variant-mistake={about}>
          <p dir="auto" className="text-destructive wrap-anywhere">{message}</p>
          {mayEdit && about !== 'rows' && <button type="button" onClick={() => (variant === null ? onChoice() : onEdit(variant))} className={ACTION}>{t(variant === null ? 'studio.tables.variants.choice.title' : 'studio.tables.variants.edit')}</button>}
        </div>
      ))}
      {others.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1">
          <h4 className="font-semibold">{t('studio.tables.variants.elsewhere')}</h4>
          <ul role="list" className="flex min-w-0 flex-col gap-1.5">
            {others.slice(0, MOST_SHOWN).map(([one, all]) => (
              <li key={one} className="wrap-anywhere"><ShellLink href={hrefOf(one === '' ? null : one)} className={LINK}><span dir="auto">{partWords(t, draft, one === '' ? null : one)}</span></ShellLink> <span className="text-secondary">{t('studio.tables.variants.wrong', { count: all!.length })}</span></li>
            ))}
          </ul>
          {others.length > MOST_SHOWN && <p className="text-secondary">{t('studio.tables.variants.elsewhereMore', { count: others.length - MOST_SHOWN })}</p>}
        </div>
      )}
    </div>
  )
}
