/** What the signed-in person has to do (BLD-3): the agents for which they answer, with the notes that must be there and are empty. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioRegistryList } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { useSession } from '../../../shell/session'
import { ShellLink } from '../../../shell/ShellLink'
import { LINK } from '../../changes/parts'
import type { StudioClient } from '../../home-store'
import { CARD, SECTION_TITLE } from '../../layout'
import { EVERYTHING, filtersPath } from './filters'
import { ValueDialog } from './ValueDialog'

/** Where the line above the list leads. */
export const TODO_ID = 'registry-todo'
/** Agents that stand here at first. */
const MOST = 5

export function Todo({ client, orgId, orgSlug, said: { todo, fields }, onChanged }: { client: StudioClient; orgId: string; orgSlug: string; said: Pick<StudioRegistryList, 'todo' | 'fields'>; onChanged(): void }) {
  const { t } = useTranslation()
  const me = useSession().session?.user ?? null
  const [open, setOpen] = useState<string | null>(null)
  if (todo.total === 0) return null
  const now = todo.agents.find(({ of }) => JSON.stringify(of) === open)
  return (
    <section aria-labelledby={TODO_ID} className={CARD} data-registry-todo={todo.total}>
      <h2 id={TODO_ID} tabIndex={-1} dir="auto" className={SECTION_TITLE}>{me?.displayName ? t('studio.registry.todo.title', { name: written(me.displayName) }) : t('studio.registry.todo.yours')}</h2>
      <ul role="list" className="flex min-w-0 flex-col gap-4">
        {todo.agents.slice(0, MOST).map(({ of, name, project, fields: missing }, index) => {
          const mine = missing.filter(({ mayChange }) => mayChange)
          const Button = index === 0 ? PrimaryButton : SecondaryButton
          return (
            <li key={JSON.stringify(of)} className="flex min-w-0 flex-col items-start gap-2 text-label-sm" data-todo-agent={name}>
              <p dir="auto" className="wrap-anywhere">
                {t('studio.registry.todo.line', { agent: written(name) })} <strong className="font-semibold">{formatList(missing.map((field) => written(field.name)))}</strong>
                {project !== null && <span className="block text-secondary">{t('studio.agents.ofProject')} {written(project)}</span>}
              </p>
              {mine.length > 0 && <Button onClick={() => setOpen(JSON.stringify(of))} aria-label={t('studio.registry.todo.fillOf', { agent: written(name) })} className="px-4 text-label-sm max-sm:min-h-11" data-fill-in="">{t('studio.registry.todo.fill')}</Button>}
              {mine.length < missing.length && <p className="text-secondary" data-todo-others="">{t('studio.registry.todo.others', { notes: formatList(missing.filter(({ mayChange }) => !mayChange).map((field) => written(field.name))) })}</p>}
            </li>
          )
        })}
      </ul>
      {todo.total > MOST && me && <ShellLink href={filtersPath(orgSlug, { ...EVERYTHING, incomplete: 'yes', owner: `person:${me.id}` })} className={`${LINK} inline-flex min-h-6 items-center self-start`} data-todo-all="">{t('studio.registry.todo.all', { number: formatNumber(todo.total) })}</ShellLink>}
      {now && (
        <ValueDialog
          client={client} orgId={orgId} title={t('studio.registry.todo.fill')} mayStayEmpty onChanged={onChanged} onDone={() => {}} onClose={() => setOpen(null)}
          targets={[{ of: now.of, name: written(now.name), now: {} }]} defs={now.fields.filter(({ mayChange }) => mayChange).flatMap((field) => { const one = fields.find((known) => known.id === field.id); return one ? [{ ...one, note: one.id }] : [] })}
        />
      )}
    </section>
  )
}
