/** What the card of an agent says about it, and its skills: which of them may be used, and what each one counts as here. A card can name hundreds. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { memo, type ReactNode, useDeferredValue, useId, useMemo, useState } from 'react'
import { useTexts } from '../../state/console.tsx'
import { Mark } from '../../systems/parts.tsx'
import { FIELD } from '../../ui/field.ts'
import { useIsLong } from '../../ui/ListForm.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { Switch } from '../../ui/Switch.tsx'
import type { Card, Skill, Skills, SkillWay } from '../words.ts'

/** More than these do not stand on one screen, so there is a search for them. */
const FEW = 12
const SIGNED = { right: 'good', none: 'none', unknown: 'info' } as const
const WAYS = ['reads', 'changes'] as const
const LOOKS: Record<SkillWay, string> = { reads: 'bg-success-tint text-success', changes: 'bg-info-tint text-info' }

export interface SkillsProps {
  /** Null: nobody has read the card, and `children` of the page says why. */
  card: Card | null
  /** Those that may be used. */
  chosen: Skills
  /** Null as a way: it may not be used. Without this, nobody changes anything here. */
  onChoose?: ((id: string, way: SkillWay | null) => void) | undefined
  /** Without it, there is no connection yet that a package could name. */
  onPackage?: ((id: string) => void) | undefined
}

/** `children`: what is to be said about the card, between its name and its skills. */
export function AgentCard({ card, children, ...skills }: SkillsProps & { card: Card; children?: ReactNode }) {
  const { t } = useTexts()
  const { name, version, description, provider, documentation, signature, speaks } = card
  const id = useId()
  return (
    <section aria-labelledby={id} className="min-w-0 rounded-lg border bg-fill-selected/40 p-4">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 items-start gap-3">
          <Mark name={visible(name)} />
          <div className="min-w-0">
            <h2 id={id} className="text-label-lg font-semibold wrap-anywhere">
              {visible(name)}
            </h2>
            <p className="text-label text-secondary wrap-anywhere">
              {provider && `${t('a2a.card.of', { provider: visible(provider.name) })} · `}
              {t('a2a.card.version', { version: visible(version) })}
              {speaks !== null && ` · ${t('a2a.card.speaks', { version: visible(speaks) })}`}
            </p>
          </div>
        </div>
        <Pill tone={SIGNED[signature]}>{t(`a2a.signature.${signature}`)}</Pill>
      </div>
      {description !== null && <p className="mt-2 max-w-prose text-label wrap-anywhere">{visible(description)}</p>}
      {documentation !== null && /^https?:/i.test(documentation) && (
        <p className="mt-1 text-label">
          <a href={documentation} target="_blank" rel="noreferrer" className="inline-flex min-h-6 items-center underline underline-offset-2 pointer-coarse:min-h-11">
            {t('a2a.card.docs')}
          </a>
        </p>
      )}
      {children && <div className="mt-3 space-y-3 empty:hidden">{children}</div>}
      <SkillList card={card} {...skills} />
    </section>
  )
}

const hasWords = ({ id, name, description, tags }: Skill, search: string): boolean => [id, name, description, ...tags].some((text) => lookedFor(text ?? '').includes(search))
const NONE: readonly never[] = []
/** With the column of the switches, and without it. */
const COLUMNS = { yes: 'sm:grid sm:grid-cols-[2.25rem_minmax(0,1fr)_minmax(0,1fr)] sm:gap-x-3', no: 'sm:grid sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:gap-x-3' } as const

/**
 * Rows far away are not drawn. Only for a list with a box of its own: a row has its real height when it comes near, and
 * where a browser does not make up for that (Safari), what stands below a short list would slide away under a press.
 */
const DRAWN_WHEN_NEAR = '[contain-intrinsic-size:auto_4rem] [content-visibility:auto]'

/** Those of the card, and those that may be used and that it does not name any more. */
export function SkillList({ card, chosen, onChoose, onPackage }: SkillsProps) {
  const { t } = useTexts()
  const title = useId()
  const [search, setSearch] = useState('')
  const wanted = useDeferredValue(lookedFor(search.trim()))
  const skills = card?.skills ?? NONE
  const shown = useMemo(() => (wanted === '' ? skills : skills.filter((skill) => hasWords(skill, wanted))), [skills, wanted])
  const gone = useMemo(() => Object.keys(chosen).filter((id) => !skills.some((skill) => skill.id === id)), [chosen, skills])
  const isLong = useIsLong(skills.length > FEW)
  const columns = COLUMNS[onChoose ? 'yes' : 'no']
  const isNothing = shown.length === 0 && gone.length === 0
  // below the name of the card, and below the title of the page where there is none
  const Title = card ? 'h3' : 'h2'
  return (
    <div className="mt-3 min-w-0">
      {isLong && (
        <label className="mb-2 block text-label">
          <span className="mb-1 block text-secondary">{t('a2a.skills.search', { count: skills.length })}</span>
          <input type="search" value={search} maxLength={200} onChange={(event) => setSearch(event.target.value)} className={FIELD} />
        </label>
      )}
      <div className={`border-b border-subtle pb-2 text-label text-secondary ${columns}`}>
        {onChoose && <span className="max-sm:hidden" />}
        <Title id={title}>{t('a2a.skills')}</Title>
        <span aria-hidden className="max-sm:hidden">
          {t('a2a.skill.countsAs')}
        </span>
      </div>
      {isNothing ? (
        <p className="py-3 text-label">{t(skills.length === 0 ? 'a2a.skills.none' : 'a2a.skills.nothing')}</p>
      ) : (
        <ul aria-labelledby={title} className={`divide-y divide-subtle ${isLong ? 'max-h-[42rem] overflow-y-auto overscroll-contain' : ''}`}>
          {wanted === '' && gone.map((id) => <GoneRow key={`gone ${id}`} id={id} way={chosen[id]!} isGone={card !== null} onChoose={onChoose} columns={columns} />)}
          {shown.map((skill) => (
            <SkillRow key={skill.id} skill={skill} way={Object.hasOwn(chosen, skill.id) ? chosen[skill.id]! : null} onChoose={onChoose} onPackage={onPackage} columns={isLong ? `${DRAWN_WHEN_NEAR} ${columns}` : columns} />
          ))}
        </ul>
      )}
    </div>
  )
}

type RowProps = Pick<SkillsProps, 'onChoose' | 'onPackage'> & { columns: string }

const SkillRow = memo(function SkillRow({ skill: { id, name, description, tags, examples, hasOrders, problem }, way, onChoose, onPackage, columns }: RowProps & { skill: Skill; way: SkillWay | null }) {
  const { t } = useTexts()
  const about = useId()
  // what counts as a change needs a limit or an approval, so whoever says nothing is on the safe side
  const [proposed, setProposed] = useState<SkillWay>(way ?? 'changes')
  const shown = way ?? proposed
  const label = visible(name === '' ? id : name)
  return (
    <li className={`py-3 ${columns}`}>
      {/* the words beside the switch are its name, so whoever presses them turns it too */}
      <label className={`flex min-w-0 items-start gap-3 max-sm:min-h-8 sm:contents ${onChoose ? 'cursor-pointer' : ''}`}>
        {onChoose && <Switch isOn={way !== null} disabled={problem !== null && way === null} aria-describedby={`${about}-does`} onTurn={(isOn) => onChoose(id, isOn ? shown : null)} className="mt-0.5" />}
        <span className="min-w-0 font-semibold wrap-anywhere">{label}</span>
      </label>
      <div className={`flex min-w-0 flex-wrap items-center gap-x-2 text-label ${onChoose ? 'max-sm:ms-12' : ''}`}>
        {onChoose ? (
          <select
            aria-label={t('a2a.skill.countsAs.of', { skill: label })}
            aria-describedby={shown === 'changes' ? `${about}-needs` : undefined}
            value={shown}
            disabled={problem !== null && way === null}
            onChange={(event) => {
              const next = event.target.value as SkillWay
              setProposed(next)
              if (way !== null) onChoose(id, next)
            }}
            className={`min-h-8 max-w-full rounded-2xl px-2.5 py-0.5 font-medium pointer-coarse:min-h-11 ${LOOKS[shown]}`}
          >
            {WAYS.map((one) => (
              <option key={one} value={one} className="bg-paper text-foreground">
                {t(`a2a.choose.${one}`)}
              </option>
            ))}
          </select>
        ) : (
          <Way way={way} />
        )}
        {/* beside the choice, because a choice cannot break its words on a phone */}
        {onChoose && shown === 'changes' && <span id={`${about}-needs`}>{t('a2a.choose.needs')}</span>}
      </div>
      <div id={`${about}-does`} className={`min-w-0 text-label ${onChoose ? 'max-sm:ms-12 sm:col-span-2 sm:col-start-2' : 'sm:col-span-2'}`}>
        <Words text={description} />
        {tags.length > 0 && <p className="text-secondary wrap-anywhere">{t('a2a.skill.tags', { tags: tags.map(visible).join(', ') })}</p>}
        {examples.length > 0 && <p className="text-secondary wrap-anywhere">{t('a2a.skill.example', { example: visible(examples[0]!) })}</p>}
        {hasOrders && <p className="font-medium text-destructive">{t('a2a.skill.orders')}</p>}
        {problem !== null && (
          <p className="font-medium text-destructive wrap-anywhere">
            {t('a2a.skill.unusable')} <span lang="en">{visible(problem)}</span>
          </p>
        )}
      </div>
      {onPackage && problem === null && way !== null && (
        <div className={onChoose ? 'max-sm:ms-12 sm:col-span-2 sm:col-start-2' : 'sm:col-span-2'}>
          <button type="button" aria-haspopup="dialog" aria-label={t('a2a.package.of', { skill: label })} onClick={() => onPackage(id)} className="min-h-6 text-label font-medium underline underline-offset-2 pointer-coarse:min-h-11">
            {t('a2a.package')}
          </button>
        </div>
      )}
    </li>
  )
})

const Way = ({ way }: { way: SkillWay | null }) => {
  const { t } = useTexts()
  return <span className={`inline-block rounded-2xl px-2.5 py-0.5 text-label font-medium ${way === null ? 'bg-fill-selected' : LOOKS[way]}`}>{t(way === null ? 'a2a.way.no' : `a2a.way.${way}`)}</span>
}

/** What the agent wrote, as far as it fits in a list. All of it stands in the file for a package. */
const Words = ({ text }: { text: string | null }) => (text === null ? null : <p className="wrap-anywhere">{visible(text.length > 300 ? `${text.slice(0, 300).toWellFormed()}…` : text)}</p>)

/** `isGone`: the card has been read, and it does not name this skill any more. Else nobody has read it here. */
function GoneRow({ id, way, isGone, onChoose, columns }: RowProps & { id: string; way: SkillWay; isGone: boolean }) {
  const { t } = useTexts()
  return (
    <li className={`py-3 ${columns}`}>
      <label className={`flex min-w-0 items-start gap-3 sm:contents ${onChoose ? 'cursor-pointer' : ''}`}>
        {onChoose && <Switch isOn onTurn={() => onChoose(id, null)} className="mt-0.5" />}
        <span className="min-w-0 font-semibold wrap-anywhere">{visible(id)}</span>
      </label>
      <div className={`min-w-0 space-y-1 text-label ${onChoose ? 'max-sm:ms-12' : ''}`}>
        <Way way={way} />
        {isGone && <p>{t('a2a.skill.gone')}</p>}
      </div>
    </li>
  )
}

/** Why the card could not be read, and what somebody can do. */
export function Unreadable({ title, message }: { title: string; message: string }) {
  return (
    <div role="alert">
      <Notice kind="bad" title={title}>
        <p lang="en" className="wrap-anywhere">
          {visible(message)}
        </p>
      </Notice>
    </div>
  )
}

/** It takes a moment before it is there, so that a quick answer does not flash. */
export function Asking() {
  const { t } = useTexts()
  return (
    <p className="flex min-h-12 items-center gap-2 rounded-lg border border-subtle bg-paper px-4 py-3 text-label-sm text-secondary animate-[appear_1ms_400ms_both]">
      <span aria-hidden="true" className="size-4 shrink-0 rounded-full border-2 border-accent border-t-transparent motion-safe:animate-spin" />
      {t('a2a.asks')}
    </p>
  )
}
