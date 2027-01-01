/** Whose templates are shown: the project's, or its organisation's, which only owners and admins of the organisation switch to (DOC-5). */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { CurrentOrg } from '../../shell/OrgRoute'
import type { OpenTemplate, TemplateScope } from './use-template'
import { memberAllows, type MemberStanding } from '@nexgile/platform-client'

interface ScopePickerProps {
  org: MemberStanding
  template: Pick<OpenTemplate, 'scope' | 'busy'>
  onScope(scope: TemplateScope): void
}

export function ScopePicker({ org, template: { scope, busy }, onScope }: ScopePickerProps) {
  const { t } = useTranslation()
  const id = useId()
  if (!memberAllows(org, 'specs.manage')) return null
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" data-template-scope-picker="">
      <legend className="mb-1.5 text-label-sm font-semibold">{t('specs.project.templates.scope.label')}</legend>
      <div data-specs-segments="filter" className="flex w-fit max-w-full flex-wrap gap-1 border border-border bg-sunken">
        {(['project', 'org'] as const).map(value => (
          <label key={value} className="flex min-h-9 min-w-0 cursor-pointer items-center gap-2 px-2.5 py-1.5 text-label-sm text-muted-foreground hover:bg-fill-hover has-[:checked]:bg-accent-tint has-[:checked]:font-medium has-[:checked]:text-accent">
            <input type="radio" name={`${id}-scope`} value={value} checked={scope === value} onChange={() => onScope(value)} disabled={busy !== null} className="size-4 shrink-0 accent-accent-solid" data-template-scope-option={value} />
            <span className="min-w-0 wrap-anywhere">{t(value === 'project' ? 'specs.project.templates.scope.project' : 'specs.project.templates.scope.org')}</span>
          </label>
        ))}
      </div>
      {scope === 'org' && <p className="text-label-sm text-foreground/70">{t('specs.project.templates.scope.orgHint')}</p>}
    </fieldset>
  )
}

/** The same choice beside the tabs (DPH-2), without the line of its own that says what it is for: that stands under the tabs. */
export function CompactScopePicker({ org, template: { scope, busy }, onScope }: ScopePickerProps) {
  const { t } = useTranslation()
  const id = useId()
  if (!memberAllows(org, 'specs.manage')) return null
  return (
    <fieldset className="min-w-0" data-template-scope-picker="">
      <legend className="sr-only">{t('specs.project.templates.scope.label')}</legend>
      <div data-specs-segments="compact" className="inline-flex max-w-full flex-wrap border border-border bg-sunken">
        {(['project', 'org'] as const).map(value => (
          <label key={value} className={SEGMENT}>
            <input type="radio" name={`${id}-scope`} value={value} checked={scope === value} onChange={() => onScope(value)} disabled={busy !== null} className={SEGMENT_INPUT} data-template-scope-option={value} />
            {t(value === 'project' ? 'specs.project.templates.scope.project' : 'specs.project.templates.scope.orgShort')}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

/** One of a few choices in a row: the radio button lies over its word, so that the keys and a screen reader find it. */
export const SEGMENT = 'relative flex min-h-8 cursor-pointer items-center px-2.5 text-label-sm text-muted-foreground has-[:checked]:bg-raised has-[:checked]:font-medium has-[:checked]:text-foreground has-[:disabled]:cursor-default has-[:disabled]:opacity-70 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent'
export const SEGMENT_INPUT = 'absolute inset-0 size-full cursor-pointer opacity-0'
