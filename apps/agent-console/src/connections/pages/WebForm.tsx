/** The form for the web: who searches, which sites may be opened, from where packages come, and what never goes out (docs/agents/web.md, docs/agents/workbench.md). */
import { useMemo } from 'react'
import { ConnectionForm, type ConnectionFormProps } from '../../http-services/pages/ConnectionForm.tsx'
import type { Draft } from '../../http-services/form.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { hideable } from '../../pages/kinds.ts'
import type { TextKey } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Choices } from '../../ui/PageField.tsx'
import { hiddenOf, hiding, lacksSites, USUALLY_HIDDEN, webAllowsMore, webForm } from '../web-form.ts'

export function WebForm({ form: described, ...props }: Omit<ConnectionFormProps, 'kind' | 'words' | 'looser' | 'more' | 'lacks'>) {
  const { t } = useTexts()
  const form = useMemo(() => webForm(described), [described])
  return (
    <ConnectionForm
      {...props} form={form} kind="web" looser={(before, now) => (webAllowsMore(before, now) ? 'connect.web.second' : null)} more={(draft, set) => <NeverSent area={props.area} draft={draft} set={set} name="connect.web.hide" hint="connect.web.hide.more" />}
      lacks={(draft) => new Map(lacksSites(draft) ? [['sites', t('connect.problem.missing')]] : [])}
    />
  )
}

/** What the connection is never told, whatever the rules of the area say. */
export function NeverSent({ area, draft, set, name, hint, usual = USUALLY_HIDDEN }: { area: AreaOfMe; draft: Draft; set(next: Draft): void; name: TextKey; hint: TextKey; usual?: readonly string[] }) {
  const { t } = useTexts()
  const hidden = hiddenOf(draft, usual)
  return (
    <>
      <section className="rounded-lg border bg-paper p-4">
        <Choices field="hide" label={t(name)} hint={t(hint)} error={null}>
          <ul className="grid gap-x-4 sm:grid-cols-2">
            {hideable(area).map((one) => (
              <li key={one}>
                <label className="flex min-h-8 items-start gap-2 text-label pointer-coarse:min-h-11 pointer-coarse:items-center">
                  <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={hidden.includes(one)} onChange={(event) => set(hiding(draft, one, event.target.checked, usual))} />
                  <span className="min-w-0 break-words">{t(`content.kind.${one}`)}</span>
                </label>
              </li>
            ))}
          </ul>
        </Choices>
      </section>
      <p className="text-label text-secondary">{t('connections.tried.made_up_service')}. {t('connections.tried.made_up_service.more')}</p>
    </>
  )
}
