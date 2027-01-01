/** Which agents answer in a chat program: those that can answer in the area, and those that the settings name and that are not active any more. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { type ReactNode, useState } from 'react'
import { useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import { Choices } from '../../ui/PageField.tsx'
import { Said } from '../../ui/Voice.tsx'
import type { Held } from '../form.ts'

/** With more than so many there is a search. */
const FEW = 8
/** So many stand below it: a thousand rows take a slow browser more than a second, and nobody reads them. */
const MOST_SHOWN = 50

interface WhoAnswersProps {
  held: Held
  chosen: readonly string[]
  isLocked: boolean
  error: ReactNode
  set(agents: string[]): void
}

export function WhoAnswers({ held, chosen, isLocked, error, set }: WhoAnswersProps) {
  const { t } = useTexts()
  const [part, setPart] = useState('')
  const [before] = useState(() => new Set(chosen))
  const known = new Map(held.agents.map(({ id, title }) => [id, title]))
  // one that somebody takes out stays in the list, so that it can come back
  const away = [...new Set([...chosen, ...agentsOf(held)])].filter((id) => !known.has(id))
  const all = [...held.agents.map(({ id, title }) => ({ id, title: visible(title) })), ...away.map((id) => ({ id, title: t('channels.agents.away', { agent: visible(id) }) }))]
  // in a long list those that answer already stand first, so that nobody has to look for them
  const inOrder = all.length > MOST_SHOWN ? all.toSorted((a, b) => Number(before.has(b.id)) - Number(before.has(a.id))) : all
  const found = inOrder.filter(({ id, title }) => [id, title].some((text) => lookedFor(text).includes(lookedFor(part.trim()))))
  const shown = found.slice(0, MOST_SHOWN)
  if (isLocked) {
    return (
      <div>
        <h3 className="mb-1 text-label font-medium">{t('channels.agents')}</h3>
        <p className="text-label break-words">{chosen.map((id) => all.find((one) => one.id === id)!.title).join(', ')}</p>
      </div>
    )
  }
  return (
    <Choices field="agents" label={t('channels.agents')} hint={t('channels.agents.hint')} error={error}>
      {all.length === 0 && <p className="text-label">{t('channels.agents.nobody')}</p>}
      {all.length > FEW && <input type="search" aria-label={t('channels.agents.search')} placeholder={t('channels.agents.search')} value={part} maxLength={200} autoComplete="off" onChange={(event) => setPart(event.target.value)} className={`${FIELD} mb-2`} />}
      {all.length > 0 && (
        <ul className="max-h-64 overflow-y-auto rounded-lg border px-3 py-1">
          {shown.map(({ id, title }) => (
            <li key={id}>
              <label className="flex min-h-8 items-center gap-2 pointer-coarse:min-h-11">
                <input type="checkbox" className="size-4 shrink-0" checked={chosen.includes(id)} onChange={({ target }) => set(target.checked ? [...chosen, id] : chosen.filter((one) => one !== id))} />
                <span className="min-w-0 break-words">
                  {title} {known.has(id) && <span className="text-label text-secondary">{id}</span>}
                </span>
              </label>
            </li>
          ))}
          {found.length === 0 && <li className="py-1 text-label">{t('channels.agents.noMatch')}</li>}
        </ul>
      )}
      {all.length > MOST_SHOWN && <Said className="mt-1 text-label text-secondary">{found.length > shown.length ? t('choices.search.more', { count: found.length - shown.length }) : null}</Said>}
    </Choices>
  )
}
const agentsOf = ({ settings }: Held): string[] => (Array.isArray(settings?.agents) ? (settings.agents as string[]) : [])
