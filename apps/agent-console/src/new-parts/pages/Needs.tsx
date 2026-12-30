/** What a part needs, whether it is there, and the way to where it is set up. */
import { partGuide } from '@nexgile/agent-spec/parts'
import type { ReactNode } from 'react'
import { type AreaOfMe, mayOpen, PAGES } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { partOf } from '../title.ts'
import { type Need, needWords, type PartNow, titlesOf } from '../words.ts'

/** The guide that says how each of them is set up, and the page of the area where that can be done, when it is there. */
const PLACES: Readonly<Record<Need['kind'], { guide: string; pages: readonly string[] }>> = {
  model: { guide: 'models', pages: ['models', 'changes'] },
  box: { guide: 'sealed-box', pages: [] },
  browser_box: { guide: 'sealed-box', pages: [] },
  computer_box: { guide: 'computer', pages: [] },
  workbench_box: { guide: 'workbench', pages: [] },
  studio: { guide: 'connect-studio', pages: ['studio'] },
  mail: { guide: 'runtime', pages: [] },
  office: { guide: 'files#files-of-old-office-programs', pages: [] },
}

const LINK = 'underline underline-offset-2'

export const GuideLink = ({ guide, children }: { guide: string; children: ReactNode }) => (
  <a href={partGuide(guide)} target="_blank" rel="noreferrer" className={LINK}>
    {children}
  </a>
)

/** Where it is set up: a page of the Console where the area has one, and otherwise its guide, because then only the settings file has it. */
export function SetUp({ area, kind }: { area: AreaOfMe; kind: Need['kind'] }) {
  const { t } = useTexts()
  const { guide, pages } = PLACES[kind]
  const page = pages.map((path) => PAGES.find((one) => one.path === path)!).find((one) => mayOpen(one, area) && (one.sees === undefined || area.sees[one.sees] === true))
  return page ? (
    <Link to={areaPath(area.id, page.path)} className={LINK}>
      {t('newParts.setUp')}
    </Link>
  ) : (
    <GuideLink guide={guide}>{t('newParts.setUp.guide')}</GuideLink>
  )
}

/** One sentence for each thing that is not there, and what the service says that is there and cannot do it. `mustOnly`: without what it can also do without. */
export function Needs({ area, part, mustOnly = false }: { area: AreaOfMe; part: PartNow; mustOnly?: boolean }) {
  const texts = useTexts()
  const missing = part.needs.filter(({ must, isThere }) => !isThere && (must || !mustOnly))
  return missing.map((need, index) => (
    <p key={index} className={need.must ? 'font-medium' : 'text-secondary'}>
      {needWords(texts, part.name, need)} <SetUp area={area} kind={need.kind} />
      {need.why !== null && (
        <span lang="en" className="block font-normal wrap-anywhere">
          {visible(need.why)}
        </span>
      )}
    </p>
  ))
}

/** The cell of the table: what is missing, or that nothing is. */
export function NeedsInShort({ area, part }: { area: AreaOfMe; part: PartNow }) {
  const texts = useTexts()
  const { t } = texts
  const words = partOf(part.name)
  const isMissing = part.needs.some(({ isThere }) => !isThere)
  return (
    <div className="space-y-1">
      {part.lacks.length > 0 && <p className="font-medium">{t('newParts.needs.parts', { parts: titlesOf(texts, part.lacks) })}</p>}
      <Needs area={area} part={part} />
      {part.lacks.length === 0 && !isMissing && <p>{t(part.needs.length === 0 && !words?.under ? 'newParts.needs.nothing' : 'newParts.needs.there')}</p>}
      {words?.leaves && <p className="text-secondary">{t(`newParts.leaves.${words.leaves.to}`)}</p>}
    </div>
  )
}
