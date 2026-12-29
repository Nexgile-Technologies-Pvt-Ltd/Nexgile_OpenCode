/** The form for the web: who searches, which sites may be opened, and what never goes out (docs/agents/web.md). */
import { ConnectionForm, type ConnectionFormProps } from '../../http-services/pages/ConnectionForm.tsx'
import type { Draft } from '../../http-services/form.ts'
import { PERSONAL } from '../../pages/kinds.ts'
import { useTexts } from '../../state/console.tsx'
import { Choices } from '../../ui/PageField.tsx'
import { hiddenOf, hiding, webAllowsMore } from '../web-form.ts'

const HIDEABLE = [...PERSONAL, 'secret'] as const

export const WebForm = (props: Omit<ConnectionFormProps, 'kind' | 'words' | 'looser' | 'more'>) => (
  <ConnectionForm {...props} kind="web" looser={(before, now) => (webAllowsMore(before, now) ? 'connect.web.second' : null)} more={(draft, set) => <NeverSent draft={draft} set={set} />} />
)

function NeverSent({ draft, set }: { draft: Draft; set(next: Draft): void }) {
  const { t } = useTexts()
  const hidden = hiddenOf(draft)
  return (
    <>
      <section className="rounded-lg border bg-paper p-4">
        <Choices field="hide" label={t('connect.web.hide')} hint={t('connect.web.hide.more')} error={null}>
          <ul className="grid gap-x-4 sm:grid-cols-2">
            {HIDEABLE.map((one) => (
              <li key={one}>
                <label className="flex min-h-8 items-start gap-2 text-label pointer-coarse:min-h-11 pointer-coarse:items-center">
                  <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={hidden.includes(one)} onChange={(event) => set(hiding(draft, one, event.target.checked))} />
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
