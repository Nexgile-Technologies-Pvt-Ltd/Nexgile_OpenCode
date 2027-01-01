/**
 * RPO-12: the owners that the CODEOWNERS files of a project name, and who each is here, with a field to choose people. The
 * page of a recovery run shows those of its areas, the project's settings all of them. A choice is saved at once and holds
 * for the whole project; nobody is told of it.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { CODE_OWNER_LIMITS, type CodeOwner } from '@nexgile/platform-client'
import { hasGoneOn } from '@nexgile/ui/focus-soon'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { useKeptMost } from '../../shell/kept-place'
import { SpecsProblemNotice } from '../components/parts'
import { useSendOf } from '../hooks/use-send'
import { PEOPLE_SELECT } from '../rule-checks/people-parts'
import { ownerKey, ownersProblem, saidOfChoice, shownOwners, type InRun, type SaidOfChoice } from './model'
import type { CodeOwnersState } from './useCodeOwners'

export const OWNERS_SHOWN = 20

interface RowProps {
  owner: CodeOwner
  /** What the owner has in the run that is shown. */
  inRun: InRun | null
  repositories: ReadonlyMap<string, string>
  /** Who can be chosen; empty for whoever may not. */
  people: ReadonlyArray<{ id: string; name: string | null }>
  onChoose: CodeOwnersState['choose']
  onStale(): void
}

function OwnerRow({ owner, inRun, repositories, people, onChoose, onStale }: RowProps) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send } = useSendOf(ownersProblem, onStale)
  const [said, setSaid] = useState<SaidOfChoice | null>(null)
  const field = useRef<HTMLSelectElement>(null)
  const back = useRef(false)
  // the field was off while the choice was saved, and the button that took a person off is gone with them
  useEffect(() => {
    if (busy || !back.current) return
    back.current = false
    if (!hasGoneOn()) field.current?.focus()
  }, [busy])
  const nameOf = (p: { name: string | null }) => p.name ?? t('specs.members.unnamed')
  const known = new Set(owner.people.map((p) => p.id))
  const others = people.filter((p) => !known.has(p.id))
  const choose = (ids: string[], words: SaidOfChoice) => {
    back.current = true
    void send(async () => {
      await onChoose(owner, ids)
      setSaid(words)
    })
  }
  const words = saidOfChoice(owner, said)
  const from = owner.repositoryIds.flatMap((r) => repositories.get(r) ?? [])
  return (
    <li className="flex min-w-0 flex-col gap-2 px-4 py-3 text-label-sm @lg:flex-row @lg:items-start @lg:justify-between @lg:gap-4" data-code-owner={owner.name} data-code-owner-match={owner.match ?? 'none'}>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p id={`${id}-name`} className="min-w-0 break-all font-mono font-medium" {...nameProps(owner.name, 200)} />
        <p className="text-foreground/70 wrap-anywhere">
          {inRun ? `${t('specs.codeOwners.inRun', { count: inRun.areas, areas: formatNumber(inRun.areas) })}, ${t('specs.recovery.area.files', { count: inRun.files, files: formatNumber(inRun.files) })}` : from.join(', ')}
        </p>
        {owner.people.length === 0 ? (
          <p data-code-owner-nobody="">{t('specs.codeOwners.nobody')}</p>
        ) : (
          <ul aria-label={t('specs.codeOwners.peopleOf', { owner: owner.name })} className="flex min-w-0 flex-wrap gap-1.5">
            {owner.people.map((p) => (
              <li key={p.id} className="inline-flex min-w-0 max-w-full items-center gap-1 rounded border border-border bg-background px-2 py-0.5" data-code-owner-person={p.id}>
                <span className="min-w-0 wrap-anywhere">{nameOf(p)}</span>
                {owner.match === 'chosen' && people.length > 0 && (
                  <button
                    type="button"
                    className="inline-flex size-6 shrink-0 items-center justify-center rounded hover:text-destructive"
                    disabled={busy}
                    aria-label={t('specs.codeOwners.removeOf', { person: nameOf(p), owner: owner.name })}
                    title={t('specs.codeOwners.removeOf', { person: nameOf(p), owner: owner.name })}
                    onClick={() => choose(owner.people.filter((o) => o.id !== p.id).map((o) => o.id), { key: 'specs.codeOwners.removed', personId: p.id, person: nameOf(p) })}
                    data-code-owner-remove=""
                  >
                    <X aria-hidden="true" className="size-3.5" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {(owner.match === 'account' || owner.match === 'email') && <p className="text-foreground/70">{t(owner.match === 'account' ? 'specs.codeOwners.byAccount' : 'specs.codeOwners.byEmail')}</p>}
        <SpecsProblemNotice problem={problem} />
        <p aria-live="polite" className="sr-only">{words ? t(words.key, words.values) : ''}</p>
      </div>
      {people.length > 0 && owner.people.length < CODE_OWNER_LIMITS.people && (
        <div className="flex w-full min-w-0 flex-col gap-1 @lg:w-56 @lg:shrink-0">
          <label htmlFor={`${id}-add`} className="sr-only">{t('specs.codeOwners.chooseOf', { owner: owner.name })}</label>
          <select
            ref={field}
            id={`${id}-add`}
            className={PEOPLE_SELECT}
            value=""
            disabled={busy || others.length === 0}
            onChange={(event) => {
              const person = others.find((p) => p.id === event.target.value)
              if (person) choose([...known, person.id], { key: 'specs.codeOwners.added', personId: person.id, person: nameOf(person) })
            }}
            data-code-owner-choose=""
          >
            <option value="">{t(owner.people.length === 0 ? 'specs.codeOwners.choose' : 'specs.codeOwners.chooseMore')}</option>
            {others.map((p) => <option key={p.id} value={p.id}>{nameOf(p)}</option>)}
          </select>
        </div>
      )}
    </li>
  )
}

/** The list, whoever has nobody here first. `run`: only the owners of its areas, with what they have there. */
export function OwnerList({ state, run = null }: { state: CodeOwnersState; run?: ReadonlyMap<string, InRun> | null }) {
  const { t } = useTranslation()
  const [limit, setLimit] = useKeptMost('code-owners', OWNERS_SHOWN)
  const { view } = state
  // the order stays while people are chosen: a row that jumps away would take the field with it
  const order = useRef<{ of: string; keys: string[] }>({ of: '', keys: [] })
  const owners = useMemo(() => {
    const now = shownOwners(view?.owners ?? [], run)
    const of = now.map((o) => ownerKey(o.name)).sort().join('\n')
    if (order.current.of !== of) order.current = { of, keys: now.map((o) => ownerKey(o.name)) }
    const by = new Map(now.map((o) => [ownerKey(o.name), o]))
    return order.current.keys.flatMap((k) => by.get(k) ?? [])
  }, [view, run])
  if (!view || owners.length === 0) return null
  const repositories = new Map(view.repositories.map((r) => [r.id, r.fullName]))
  const left = owners.length - limit
  return (
    <>
      <ul className="@container flex min-w-0 flex-col divide-y divide-border" data-code-owners={owners.length}>
        {owners.slice(0, limit).map((o) => <OwnerRow key={ownerKey(o.name)} owner={o} inRun={run?.get(ownerKey(o.name)) ?? null} repositories={repositories} people={view.mayChoose ? view.people : []} onChoose={state.choose} onStale={state.read} />)}
      </ul>
      {left > 0 && (
        <div className="px-4 py-3">
          <SecondaryButton onClick={() => setLimit(limit + OWNERS_SHOWN)} data-code-owners-more={left}>{t('specs.codeOwners.more', { count: Math.min(OWNERS_SHOWN, left), number: formatNumber(Math.min(OWNERS_SHOWN, left)), left: formatNumber(left) })}</SecondaryButton>
        </div>
      )}
    </>
  )
}
