/**
 * The number after the faces in the line of a page ("+28"): a press on it opens the list of everybody who is here, whoever looks at
 * it first and then in the order of the names, so that one person is found among fifty.
 */
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { formatNumber } from '../../format'
import { initialsOf } from '../../initials'
import type { PageBarPerson } from './PageBar'
import { compareNames } from '../by-name'

export function EverybodyHere({ people, more, label, title }: { people: readonly PageBarPerson[]; more: number; label: string; title: string }) {
  const { t } = useTranslation()
  const list = useRef<HTMLUListElement>(null)
  const byName = [...people].sort((a, b) => Number(b.self ?? false) - Number(a.self ?? false) || compareNames(a.name, b.name))
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger aria-haspopup="dialog" title={title} className="page-bar-more-people" data-everybody-here="">
        <span aria-hidden="true">+{more > 99 ? 99 : more}</span>
        <span className="sr-only">{t('specs.pageBar.morePeople', { count: more })}</span>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          role="dialog"
          aria-orientation={undefined}
          aria-labelledby={undefined}
          aria-label={label}
          align="end"
          sideOffset={6}
          collisionPadding={12}
          className="page-bar-menu page-bar-everybody"
          data-everybody=""
          // the list takes the keys: arrows and Page down move it, as any text that is longer than its box
          onFocus={(event) => {
            if (event.target === event.currentTarget) list.current?.focus({ preventScroll: true })
          }}
        >
          <p aria-hidden="true">{label} <span>{formatNumber(people.length)}</span></p>
          <ul ref={list} tabIndex={0} aria-label={label}>
            {byName.map((person) => (
              <li key={person.id} data-person={person.id}>
                <span aria-hidden="true">{initialsOf(person.name)}</span>
                <span dir="auto">{person.self ? t('specs.editor.presence.you', { name: person.name }) : person.name}</span>
              </li>
            ))}
          </ul>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}
