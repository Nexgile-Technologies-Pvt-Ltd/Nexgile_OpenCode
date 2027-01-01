/** The button "Choose from Jira" at a field that names something of a company's system (CNX-7). A field without such a choice has none. */
import { Suspense, useMemo, useState } from 'react'
import { ListChecks } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { appOf, type KnownSystems } from '@nexgile/agent-spec/apps'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { choiceAt } from '@nexgile/agent-spec/forms'
import type { Json, StepPath } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { FOCUS } from '../changes/parts'
import { chosenIn, takenInto } from './choosing'
import { titleOfChoice, type Company } from './company-fields'

// Only who presses the button needs it
const ChooseDialog = lazyPart(() => import('./ChooseDialog').then((module) => ({ default: module.ChooseDialog })))

export interface ChooseFromProps {
  company: Company
  files: PackageFiles
  file: string
  path: StepPath
  systems: KnownSystems
  value: Json | undefined
  /** What the field is called. */
  label: string
  onSet(value: Json | undefined): void
}

export function ChooseFrom({ company, files, file, path, systems, value, label, onSet }: ChooseFromProps) {
  const { t } = useTranslation()
  // The path is a new list each time the page is drawn
  const place = path.join('.')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const here = useMemo(() => choiceAt(files, file, path, systems), [files, file, place, systems])
  const [isOpen, setIsOpen] = useState(false)
  const facts = here && appOf(systems.apps, here.app)
  if (!here || !facts) return null
  const system = facts.name
  // A number says nothing to a person. What it stands for is known since they chose it.
  const titles = chosenIn(value).map((one) => titleOfChoice(company, here.choice, one)).filter((one) => one !== null)
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <button
        type="button" onClick={() => setIsOpen(true)} aria-label={t('studio.ready.choose.openFor', { name: label, system })} data-choose-from={here.choice}
        className={`inline-flex min-h-7 items-center gap-1 rounded-md border border-border bg-raised px-2 py-0.5 text-start text-label-sm hover:bg-fill-hover ${FOCUS}`}
      >
        <ListChecks aria-hidden="true" className="size-3.5 shrink-0" />{t('studio.ready.choose.open', { system })}
      </button>
      {titles.length > 0 && <span className="min-w-0 text-label-sm text-secondary wrap-anywhere" data-choose-titles=""><bdi>{titles.map((one) => written(one)).join(', ')}</bdi></span>}
      {isOpen && (
        <Suspense>
          <ChooseDialog company={company} here={here} facts={facts} value={value} onClose={() => setIsOpen(false)} onTake={(chosen) => { setIsOpen(false); onSet((takenInto(value, chosen, here.isMany) ?? undefined) as Json | undefined) }} />
        </Suspense>
      )}
    </div>
  )
}
