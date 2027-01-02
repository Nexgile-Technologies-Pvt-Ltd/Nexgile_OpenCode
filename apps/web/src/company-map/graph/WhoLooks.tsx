/** Who else looks at the map (GRF-5): in the card beside the picture, and at the boxes that they have open. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formatNumber } from '../../format'
import { initialsOf } from '../../initials'
import type { Looker, Lookers } from './lookers'

/** What can be pressed is called by what stands on it too, for whoever speaks to the computer. So many faces beside each other. The others are in the list. */
const FACES = 4
const TINTS = ['bg-accent-tint text-accent', 'bg-info-tint text-[var(--info-text)]', 'bg-success-tint text-[var(--success-text)]'] as const
/** The same person has the same colour everywhere and every time. */
const tintOf = (id: string): string => TINTS[[...id].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) % 9973, 7) % TINTS.length]!
const FACE = 'grid size-7 shrink-0 place-items-center rounded-full text-[0.6875rem] font-semibold leading-none forced-colors:border'

export function Face({ person: { id, name }, className = '' }: { person: Pick<Looker, 'id' | 'name'>; className?: string }) {
  return <span aria-hidden="true" className={`${FACE} ${tintOf(id)} ${className}`}>{initialsOf(name?.trim() || '?')}</span>
}

export function WhoLooks({ lookers: { people, more }, titleOf, onGo }: { lookers: Lookers; /** Null: it is not in this picture. */ titleOf(key: string): string | null; onGo(key: string): void }) {
  const { t } = useTranslation()
  const list = useId()
  const [isOpen, setIsOpen] = useState(false)
  if (people.length === 0) return null
  const nameOf = ({ name }: Looker): string => name?.trim() || t('companyMap.graph.lookers.nameless')
  const opened = ({ open }: Looker): { key: string; title: string } | null => {
    for (const key of open) {
      const title = titleOf(key)
      if (title !== null) return { key, title }
    }
    return null
  }
  const [name, other] = [nameOf(people[0]!), people[1] && nameOf(people[1])]
  const others = people.length + more - 2
  const hasList = people.length > FACES || more > 0
  const shown = people.slice(0, hasList ? FACES - 1 : FACES)
  return (
    <div className="flex min-w-0 flex-col gap-2 border-t border-border pt-3" data-map-lookers={people.length + more}>
      <div className="flex min-w-0 items-center gap-2">
        <ul role="list" aria-label={t('companyMap.graph.lookers.label')} className="flex shrink-0 gap-1.5 pointer-coarse:gap-2">
          {shown.map((person) => {
            const at = opened(person)
            return (
              <li key={person.id} data-looker={person.id}>
                {at ? (
                  <button type="button" title={t('companyMap.graph.lookers.goTo', { name: nameOf(person), entry: at.title })} aria-label={`${initialsOf(nameOf(person))}: ${t('companyMap.graph.lookers.goTo', { name: nameOf(person), entry: at.title })}`} onClick={() => onGo(at.key)} className="grid place-items-center rounded-full outline-none hover:ring-2 hover:ring-border focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:size-11" data-goes-to={at.key}><Face person={person} /></button>
                ) : <span title={nameOf(person)} className="grid place-items-center pointer-coarse:size-11"><Face person={person} /><span className="sr-only">{nameOf(person)}</span></span>}
              </li>
            )
          })}
          {hasList && (
            <li>
              <button type="button" aria-expanded={isOpen} aria-controls={list} aria-label={`+${formatNumber(people.length + more - shown.length)}: ${t('companyMap.graph.lookers.all')}`} title={t('companyMap.graph.lookers.all')} onClick={() => setIsOpen(!isOpen)} className={`${FACE} bg-fill-hover text-foreground outline-none hover:ring-2 hover:ring-border focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:size-11`} data-all-lookers="">+{formatNumber(people.length + more - shown.length)}</button>
            </li>
          )}
        </ul>
        <p className="min-w-0 flex-1 text-label-sm text-secondary wrap-anywhere" data-lookers-words="">
          {other === undefined ? t('companyMap.graph.lookers.one', { name }) : others === 0 ? t('companyMap.graph.lookers.two', { name, other }) : t('companyMap.graph.lookers.many', { name, other, count: others })}
        </p>
      </div>
      {hasList && isOpen && (
        <ul id={list} role="list" className="flex max-h-56 min-w-0 flex-col gap-1.5 overflow-y-auto" data-lookers-list="">
          {people.map((person) => {
            const at = opened(person)
            return (
              <li key={person.id} className="flex min-w-0 items-center gap-2 text-label-sm">
                <Face person={person} />
                <span dir="auto" className="min-w-0 truncate" title={nameOf(person)}>{nameOf(person)}</span>
                {at && <button type="button" dir="auto" onClick={() => onGo(at.key)} className="ms-auto max-w-[50%] shrink-0 truncate rounded-sm font-medium text-accent underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11" title={at.title} data-goes-to={at.key}>{at.title}</button>}
              </li>
            )
          })}
          {more > 0 && <li className="text-label-sm text-secondary">{t('companyMap.graph.lookers.more', { count: more })}</li>}
        </ul>
      )}
    </div>
  )
}
