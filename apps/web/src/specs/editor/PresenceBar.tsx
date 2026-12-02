/**
 * The people in the document (SPC-03 step 6): an avatar per person with their name, and "N people here". The colours
 * are the server's; the initials sit on a background picked for a 4.5:1 contrast (`caretLabelColours`).
 */
import { useTranslation } from 'react-i18next'
import { initialsOf, MAX_AVATARS, type PresentPerson } from './presence'
import { caretLabelColours } from './status'

export function PresenceBar({ people }: { people: readonly PresentPerson[] }) {
  const { t } = useTranslation()
  const shown = people.slice(0, MAX_AVATARS)
  const more = people.length - shown.length
  return (
    <div className="flex items-center gap-2" data-presence={people.length}>
      <ul className="flex -space-x-1.5" aria-label={t('specs.editor.presence.label')}>
        {shown.map(person => {
          const { background, text } = caretLabelColours(person.color)
          const name = person.self ? t('specs.editor.presence.you', { name: person.name }) : person.name
          return (
            <li key={person.id} data-presence-person={person.id} data-presence-self={person.self || undefined}>
              <span
                role="img"
                aria-label={name}
                title={name}
                style={{ backgroundColor: background, color: text }}
                className="inline-flex size-7 items-center justify-center rounded-full border-2 border-background text-[0.7rem] font-semibold"
              >
                {initialsOf(person.name)}
              </span>
            </li>
          )
        })}
        {more > 0 && (
          <li>
            <span className="inline-flex size-7 items-center justify-center rounded-full border-2 border-background bg-foreground/10 text-[0.7rem]">+{more}</span>
          </li>
        )}
      </ul>
      <span className="text-label-sm text-foreground/70" data-presence-count={people.length}>
        {t('specs.editor.presence.count', { count: people.length })}
      </span>
    </div>
  )
}
