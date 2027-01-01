import type { ReactNode } from 'react'
import type { TextKey } from '../../../i18n/index.ts'
import { useTexts } from '../../../state/console.tsx'
import { dayIn } from '../../../ui/time.ts'

type Words = `connections.together.project.${string}` & TextKey

/** What an agent has made, drawn as people see it over there. Nothing in it can be pressed. */
function Made({ of, what, children }: { of: string; what: Words; children: ReactNode }) {
  const { t } = useTexts()
  return (
    <section aria-labelledby={`made-in-${of}`} className="rounded-lg bg-fill-selected p-3">
      <h3 id={`made-in-${of}`} className="text-label-lg font-semibold break-words">
        {t(what, { name: t('connections.together.project.name') })}
      </h3>
      <p className="mb-2 text-label text-secondary">{t('connections.together.project.made')}</p>
      {children}
    </section>
  )
}

/** The usual work of the template and what only this order needs, with its days moved to the beginning on 1 February 2027. */
const SECTIONS: ReadonlyArray<readonly [title: Words, work: ReadonlyArray<readonly [title: Words, day: string]>]> = [
  ['connections.together.project.contract', [['connections.together.project.contract.sign', '2027-02-03']]],
  ['connections.together.project.building', [['connections.together.project.building.painters', '2027-02-08'], ['connections.together.project.building.walls', '2027-02-19']]],
  ['connections.together.project.furnishing', [['connections.together.project.furnishing.lamps', '2027-02-22'], ['connections.together.project.furnishing.shelves', '2027-02-24']]],
  ['connections.together.project.opening', [['connections.together.project.opening.doors', '2027-03-01']]],
]
export function MadeInAsana() {
  const { t, language } = useTexts()
  return (
    <Made of="asana" what="connections.together.project.asana">
      <ul className="space-y-2 rounded-lg bg-paper p-3 text-label">
        {SECTIONS.map(([title, work]) => (
          <li key={title}>
            <p className="font-semibold">{t(title)}</p>
            <ul>
              {work.map(([words, day]) => (
                <li key={words} className="flex flex-wrap justify-between gap-x-3 border-t border-subtle py-1">
                  <span className="min-w-0 break-words">{t(words)}</span>
                  <span className="text-secondary">{dayIn(language, day)}</span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </Made>
  )
}

const LISTS: ReadonlyArray<readonly [title: Words, cards: readonly Words[]]> = [
  ['connections.together.project.findOut', ['connections.together.project.findOut.place', 'connections.together.project.building.painters']],
  ['connections.together.project.agree', ['connections.together.project.contract.sign']],
  ['connections.together.project.prepare', ['connections.together.project.furnishing.lamps', 'connections.together.project.prepare.sign']],
  ['connections.together.project.do', ['connections.together.project.furnishing.shelves']],
  ['connections.together.project.handOver', ['connections.together.project.opening.doors']],
]
export function MadeInTrello() {
  const { t } = useTexts()
  return (
    <Made of="trello" what="connections.together.project.trello">
      <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9.5rem),1fr))] gap-2 text-label">
        {LISTS.map(([title, cards]) => (
          <li key={title} className="min-w-0 rounded-lg bg-paper p-2">
            <p className="mb-1.5 font-semibold break-words">{t(title)}</p>
            <ul className="space-y-1.5">
              {cards.map((card) => (
                <li key={card} className="rounded-lg border px-2 py-1 break-words">
                  {t(card)}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </Made>
  )
}
