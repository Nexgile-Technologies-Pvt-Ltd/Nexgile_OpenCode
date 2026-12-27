/**
 * **Where should the agent work?** on a work item's page: on this computer, in a local checkout of the item's repository
 * (`WorkItemRun.tsx`), or in the cloud, which the web app asks for (the workspace and a limit in dollars), so its page opens
 * in the browser. A task of a story with others left is done with them, in one pull request, or by itself.
 *
 * While an agent in the cloud has the item, the card says what it does and offers no second start.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Cloud, ExternalLink, FolderGit2, Laptop, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { WorkItemGetResult } from '@nexgile/shared/cloud/work-items'
import { cloudRunWord, isOpenableUrl, storyChoice } from './work-items-view'
import { WorkItemRun } from './WorkItemRun'

type Loaded = Extract<WorkItemGetResult, { ok: true }>
type Place = 'here' | 'cloud'

function Choice({ name, checked, onChoose, title, hint, icon: Icon, testId }: { name: string; checked: boolean; onChoose: () => void; title: string; hint?: string; icon?: LucideIcon; testId: string }) {
  return (
    <label className={cn('flex min-w-0 cursor-pointer items-start gap-2 rounded-md border bg-background px-3 py-2 focus-within:ring-2 focus-within:ring-focus', checked ? 'border-accent' : 'border-subtle')}>
      <input type="radio" name={name} checked={checked} onChange={onChoose} className="mt-0.5 shrink-0 accent-accent" data-testid={testId} />
      {Icon && <Icon className="mt-0.5 size-4 shrink-0 text-secondary" aria-hidden="true" />}
      <span className="flex min-w-0 flex-col">
        <span className="text-label font-medium">{title}</span>
        {hint && <span className="text-label-sm text-tertiary">{hint}</span>}
      </span>
    </label>
  )
}

export function WorkItemPlace({
  workspaceId,
  organisation,
  loaded,
  onChanged,
  announce,
  onSignIn,
  openInBrowser,
}: {
  workspaceId: string
  organisation: string
  loaded: Loaded
  onChanged: () => void
  announce: (text: string) => void
  onSignIn: () => void
  openInBrowser: (url: string) => void
}) {
  const { t, i18n } = useTranslation()
  const { item, targets, run } = loaded
  const choice = storyChoice(item)
  const [whole, setWhole] = useState<boolean | null>(null)
  const [place, setPlace] = useState<Place>('here')
  const wholeStory = choice !== null && (whole ?? choice.suggested)
  const going = !!run && !run.ended && !run.gone
  const cloud = !going && item.startInCloud && isOpenableUrl(item.startInCloud.item) ? item.startInCloud : null
  const inCloud = cloud !== null && place === 'cloud'
  const repositories = item.repositories.map(repo => repo.fullName)
  if (item.spec?.repository && !repositories.some(name => name.toLowerCase() === item.spec!.repository!.toLowerCase())) repositories.push(item.spec.repository)
  const asked = item.cloudRun ? cloudRunWord(item.cloudRun) : null
  const list = new Intl.ListFormat(i18n.language, { style: 'long', type: 'conjunction' })
  const openCloud = () => {
    if (!cloud) return
    openInBrowser(wholeStory && isOpenableUrl(cloud.story) ? cloud.story : cloud.item)
    announce(t('specs.workItems.desktop.cloudOpened'))
  }

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-subtle bg-sunken p-4" aria-labelledby="work-item-place" data-testid="work-item-place">
      <h3 id="work-item-place" className="text-label-lg font-semibold">{t('specs.workItems.desktop.where')}</h3>

      {item.cloudRun && asked && (
        <div className="flex flex-wrap items-center gap-2 text-label" data-testid="work-item-cloud-run">
          <Cloud className="size-4 shrink-0 text-secondary" aria-hidden="true" />
          <span>
            <span className="font-medium">{t(asked.key, asked.values ? { keys: list.format(asked.values.keys), count: asked.values.keys.length } : undefined)}</span>
            {item.cloudRun.requestedBy && <span className="text-secondary">{' · '}{t('specs.workItems.desktop.cloudAskedBy', { name: item.cloudRun.requestedBy })}</span>}
          </span>
          {isOpenableUrl(item.url) && (
            <Button type="button" variant="ghost" size="sm" onClick={() => openInBrowser(item.url)}>
              <ExternalLink /> {t('specs.workItems.desktop.openInBrowser')}
            </Button>
          )}
        </div>
      )}

      {choice && !going && !item.cloudRun && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-label-sm font-semibold text-secondary">{t('specs.workItems.desktop.what')}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            <Choice name="work-item-what" checked={wholeStory} onChoose={() => setWhole(true)} title={t('specs.workItems.desktop.wholeStory')} hint={t('specs.workItems.desktop.wholeStoryHint', { count: choice.keys.length })} testId="work-item-whole-story" />
            <Choice name="work-item-what" checked={!wholeStory} onChoose={() => setWhole(false)} title={t('specs.workItems.desktop.onlyThis', { key: item.key })} hint={item.title} testId="work-item-only-this" />
          </div>
        </fieldset>
      )}

      {cloud && (
        <fieldset className="flex flex-col gap-2">
          <legend className="sr-only">{t('specs.workItems.desktop.where')}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            <Choice name="work-item-where" checked={!inCloud} onChoose={() => setPlace('here')} title={t('specs.workItems.desktop.onThisComputer')} hint={t('specs.workItems.desktop.hereHint')} icon={Laptop} testId="work-item-here" />
            <Choice name="work-item-where" checked={inCloud} onChoose={() => setPlace('cloud')} title={t('specs.workItems.desktop.inTheCloud')} hint={t('specs.plan.build.cloudHint')} icon={Cloud} testId="work-item-cloud" />
          </div>
        </fieldset>
      )}

      {inCloud ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 flex-1 text-label-sm text-secondary">{t('specs.workItems.desktop.cloudAbout')}</p>
          <Button type="button" size="sm" onClick={openCloud} data-testid="work-item-start-cloud">
            <ExternalLink /> {t('specs.workItems.desktop.startCloud')}
          </Button>
        </div>
      ) : (
        <>
          {repositories.length === 0 ? (
            <p className="text-label text-secondary">{t('specs.workItems.desktop.noRepository')}</p>
          ) : targets.length === 0 ? (
            <p className="text-label text-secondary" data-testid="work-item-no-target">{t('specs.workItems.desktop.noTarget', { repositories: repositories.join(', ') })}</p>
          ) : (
            <ul className="flex flex-col gap-1" data-testid="work-item-targets">
              {targets.map(target => (
                <li key={target.projectId} className="flex items-center gap-2 text-label">
                  <FolderGit2 className="size-3.5 shrink-0 text-tertiary" aria-hidden="true" />
                  <span className="font-medium">{target.projectName}</span>
                  <span className="min-w-0 truncate font-mono text-label-sm text-tertiary">{target.folder}</span>
                  {!target.trusted && <span className="text-label-sm text-info">{t('specs.workItems.desktop.notTrusted')}</span>}
                </li>
              ))}
            </ul>
          )}
          {!going && !item.cloudRun && repositories.length > 0 && <p className="text-label-sm text-secondary">{t('specs.workItems.desktop.hereAbout')}</p>}
        </>
      )}
      {(repositories.length > 0 || loaded.specTask || run) && (
        <WorkItemRun
          workspaceId={workspaceId}
          organisation={organisation}
          loaded={loaded}
          wholeStory={wholeStory}
          canStart={!inCloud && !item.cloudRun}
          onChanged={onChanged}
          announce={announce}
          onSignIn={onSignIn}
        />
      )}
    </section>
  )
}
