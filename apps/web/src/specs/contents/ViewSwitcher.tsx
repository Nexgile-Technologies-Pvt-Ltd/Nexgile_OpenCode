/** DOC-7: the two views of a project's specs: the contents, in folders, and the latest changes. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Clock3, FolderTree } from 'lucide-react'
import { useNewScreens } from '../hooks/useNewScreens'
import type { SpecsView } from './view-state'

const VIEWS = [
  { id: 'contents', key: 'specs.contents.view.contents', icon: FolderTree },
  { id: 'changes', key: 'specs.contents.view.changes', icon: Clock3 },
] as const

export function ViewSwitcher({ view, onView }: { view: SpecsView; onView(view: SpecsView): void }) {
  const { t } = useTranslation()
  const name = useId()
  // it stands in the line of the project's lists there, and is no higher than they are
  const newScreens = useNewScreens()
  return (
    <fieldset className="w-fit max-w-full min-w-0" data-specs-view={view}>
      <legend className="sr-only">{t('specs.contents.view.label')}</legend>
      <div data-specs-segments={newScreens ? 'compact' : 'standard'} className="inline-flex max-w-full flex-wrap gap-1 border border-border bg-sunken">
        {VIEWS.map(({ id, key, icon: Icon }) => (
          <label key={id} className={`inline-flex ${newScreens ? 'min-h-8' : 'min-h-9'} cursor-pointer items-center gap-2 px-3 text-label-sm font-medium has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent ${view === id ? 'bg-accent-tint text-accent' : 'text-muted-foreground hover:bg-fill-hover hover:text-foreground'}`}>
            <input type="radio" name={name} value={id} checked={view === id} onChange={() => onView(id)} className="sr-only" data-specs-view-choice={id} />
            <Icon aria-hidden="true" className="size-4 shrink-0" />
            {t(key)}
          </label>
        ))}
      </div>
    </fieldset>
  )
}
