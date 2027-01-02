/** The rights of a role by group: what each opens, and whether the role has it (CTL-3). Only looked at for a built-in role, with switches for an own one. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Lock, Minus } from 'lucide-react'
import { takenBy, type RightId } from '@nexgile/platform-client'
import { formatNumber } from '../format'
import { ListSearch } from '../settings/components/SettingsList'
import { SettingsSwitch } from '../settings/components/SettingsSwitch'
import { GROUP_WORDS, lackedFor, matches, RIGHTS_BY_GROUP, turned } from './model'
import { rightNames } from './RoleDialogs'

const CHIP = 'inline-flex rounded-full px-2 py-0.5 text-caption font-medium'

export interface RightsTableProps {
  rights: readonly RightId[]
  /** What the role had when it was saved last, and the rights that came since. */
  saved: readonly string[]
  newRights: readonly string[]
  /** Rights that nobody can use here now, and that the table does not name. */
  unseen: ReadonlySet<RightId>
  /** The rights of the person who looks. */
  mine: readonly string[]
  busy: boolean
  /** Null: the role cannot be changed. */
  onChange: ((rights: readonly RightId[]) => void) | null
}

export function RightsTable({ rights, saved, newRights, unseen, mine, busy, onChange }: RightsTableProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [search, setSearch] = useState('')
  const [said, setSaid] = useState('')
  const everyRight = RIGHTS_BY_GROUP.map(({ group, rights: all }) => ({ group, rights: all.filter(right => !unseen.has(right)) }))
  const groups = everyRight
    .map(({ group, rights: all }) => ({ group, all, shown: all.filter(right => search.trim() === '' || matches(t(`web.roles.right.${right}.name`), search) || matches(t(`web.roles.right.${right}.opens`), search) || matches(t(GROUP_WORDS[group]), search)) }))
    .filter(({ shown }) => shown.length > 0)

  function turn(right: RightId, isOn: boolean) {
    const next = turned(rights, right, isOn)
    const name = t(`web.roles.right.${right}.name`)
    setSaid(next.along.length === 0 ? '' : t(isOn ? 'web.roles.rights.turnedOnToo' : 'web.roles.rights.turnedOffToo', { count: next.along.length, rights: rightNames(next.along, t, locale), right: name }))
    onChange?.(next.rights)
  }

  return (
    <div className="flex min-w-0 flex-col gap-3" data-role-rights={rights.length}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-label font-semibold">{t('web.roles.rights.title')} <span className="text-label-sm font-normal tabular-nums text-secondary">{t('web.roles.person.some', { has: formatNumber(rights.filter(right => !unseen.has(right)).length, { locale }), all: formatNumber(everyRight.reduce((sum, { rights: all }) => sum + all.length, 0), { locale }) })}</span></h3>
        <ListSearch label={t('web.roles.rights.search')} value={search} onChange={setSearch} />
      </div>
      <p role="status" data-press-result="" className="text-label-sm text-secondary empty:hidden" data-role-along="">{said}</p>
      {groups.length === 0 && <p className="text-label-sm text-secondary" role="status">{t('web.roles.rights.nothingFound')}</p>}
      {groups.map(({ group, all, shown }) => (
        <section key={group} aria-labelledby={`${id}-${group}`} className="min-w-0 rounded-lg border border-border" data-role-group={group}>
          <h4 id={`${id}-${group}`} className="flex items-center justify-between gap-x-2 rounded-t-lg bg-sunken px-3 py-2 text-label-sm font-semibold @max-[14rem]:flex-wrap">
            <span className="min-w-0 wrap-anywhere">{t(GROUP_WORDS[group])}</span>
            <span className="shrink-0 text-caption font-normal tabular-nums text-secondary">{t('web.roles.person.some', { has: formatNumber(all.filter(right => rights.includes(right)).length, { locale }), all: formatNumber(all.length, { locale }) })}</span>
          </h4>
          <ul className="divide-y divide-border border-t border-border">
            {shown.map(right => <Row key={right} right={right} id={`${id}-${right}`} has={rights.includes(right)} lacked={lackedFor(right, saved, mine)} isNew={newRights.includes(right)} isMine={mine.includes(right)} busy={busy} onTurn={onChange ? isOn => turn(right, isOn) : null} />)}
          </ul>
        </section>
      ))}
    </div>
  )
}

function Row({ right, id, has, lacked, isNew, isMine, busy, onTurn }: { right: RightId; id: string; has: boolean; lacked: readonly RightId[]; isNew: boolean; isMine: boolean; busy: boolean; onTurn: ((isOn: boolean) => void) | null }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const along = takenBy(right)
  const isLocked = onTurn !== null && !has && lacked.length > 0
  const name = t(`web.roles.right.${right}.name`)
  const notes = onTurn === null ? [] : [
    ...(along.length > 0 ? [t('web.roles.rights.takes', { rights: rightNames(along, t, locale) })] : []),
    ...(isLocked ? [isMine ? t('web.roles.rights.lockedAlong', { rights: rightNames(lacked, t, locale) }) : t('web.roles.rights.locked')] : []),
    ...(has && !isMine ? [t('web.roles.rights.onlyOff')] : []),
  ]
  return (
    <li className="flex min-w-0 items-start gap-3 px-3 py-2.5 @max-[14rem]:flex-col" data-role-right={right} data-on={has}>
      <div className="grid min-w-0 flex-1 gap-x-4 gap-y-1 @md:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
        <div className="flex min-w-0 flex-wrap content-start items-center gap-1.5">
          <label htmlFor={onTurn && !isLocked ? id : undefined} className="min-w-0 text-label-sm font-medium wrap-anywhere">{name}</label>
          {onTurn && isNew && !has && <span className={`${CHIP} bg-accent-tint text-accent`} data-role-right-new="">{t('web.roles.rights.new')}</span>}
          {onTurn && !isMine && <span className={`${CHIP} bg-info-tint text-info`} data-role-right-lacked="">{t('web.roles.rights.notYours')}</span>}
        </div>
        <div id={`${id}-about`} className="flex min-w-0 flex-col gap-0.5 text-label-sm text-secondary wrap-anywhere">
          <span>{t(`web.roles.right.${right}.opens`)}</span>
          {notes.map(note => <span key={note} className="text-caption text-tertiary">{note}</span>)}
        </div>
      </div>
      {isLocked ? (
        <span className="grid h-5 w-9 shrink-0 place-items-center text-tertiary" data-role-right-locked=""><Lock aria-hidden="true" className="size-4" /><span className="sr-only">{t('web.roles.rights.cannot')}</span></span>
      ) : onTurn ? (
        <SettingsSwitch id={id} checked={has} disabled={busy} aria-describedby={`${id}-about`} onChange={event => onTurn(event.target.checked)} />
      ) : (
        <span className={`grid h-5 w-9 shrink-0 place-items-center ${has ? 'text-accent' : 'text-tertiary'}`}>{has ? <Check aria-hidden="true" className="size-4" /> : <Minus aria-hidden="true" className="size-4" />}<span className="sr-only">{t(has ? 'web.roles.rights.yes' : 'web.roles.rights.no')}</span></span>
      )}
    </li>
  )
}
