/** RVW-2: what is wrong with the words that a comment is on, or nothing: a comment without a kind is a normal one. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { FINDING_KINDS, type FindingKind } from '@nexgile/platform-client'
import { KIND_LOOK } from '../components/KindChip'

export function KindField({ kind, disabled, onKind }: { kind: FindingKind | null; disabled: boolean; onKind(kind: FindingKind | null): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-label-sm">
      <label htmlFor={id} className="font-medium">
        {t('specs.comments.kinds.field')}
      </label>
      <select
        id={id}
        value={kind ?? ''}
        disabled={disabled}
        onChange={(event) => onKind(FINDING_KINDS.find((one) => one === event.target.value) ?? null)}
        className="h-7 max-w-full rounded-md border border-[color:var(--border-control)] bg-background px-1.5 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:h-11"
        data-comment-kind={kind ?? ''}
      >
        <option value="">{t('specs.comments.kinds.noKind')}</option>
        {FINDING_KINDS.map((one) => (
          <option key={one} value={one}>
            {t(KIND_LOOK[one].word)}
          </option>
        ))}
      </select>
    </div>
  )
}
