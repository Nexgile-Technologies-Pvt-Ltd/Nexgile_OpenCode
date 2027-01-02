/**
 * What the search finds by its name alone (SPC-14): feedback, releases, files of Knowledge and the other things that have pages
 * of their own. `NamedThings` is their part of the search page, one line for each; `NamedLine` is one of them in the box.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecsSearchNamed } from '@nexgile/platform-client'
import { Tag } from 'lucide-react'
import { formatNumber } from '../../format'
import { useKeptOpen } from '../../shell/kept-place'
import { KeyBadge, ShellLink } from '../components/parts'
import { nameAndTell } from '../by-name'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { NAMED_KEYS, namedTells, PAGE_NAMED } from './model'

/** What it is, whose it is, and its key: `FB-12`. */
function Kind({ thing }: { thing: SpecsSearchNamed }) {
  const { t } = useTranslation()
  return <span className="shrink-0 text-label-sm text-muted-foreground">{t(thing.kind === 'knowledge' && thing.projectId === null ? 'specs.search.named.kind.orgKnowledge' : NAMED_KEYS[thing.kind])}</span>
}

/** `tell`: what tells it from another one of its name. */
export function NamedLine({ thing, tell }: { thing: SpecsSearchNamed; tell: string | undefined }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <Kind thing={thing} />
      {thing.projectKey && <KeyBadge projectKey={thing.projectKey} />}
      {thing.programme && <span className="min-w-0 truncate text-caption text-muted-foreground" data-search-programme="">{thing.programme}</span>}
      {thing.key && <span className="shrink-0 font-mono text-label-sm">{thing.key}</span>}
      <span className="min-w-0 font-medium wrap-anywhere" data-search-title="">{nameAndTell(thing.title, tell)}</span>
    </div>
  )
}

export function NamedThings({ things }: { things: readonly SpecsSearchNamed[] }) {
  const { t } = useTranslation()
  const id = useId()
  const [all, setAll] = useKeptOpen('named-things')
  if (things.length === 0) return null
  const shown = all ? things : things.slice(0, PAGE_NAMED)
  const hidden = things.length - shown.length
  const tells = namedTells(things, t)
  return (
    <section aria-labelledby={`${id}-title`} className={`${SPECS_PANEL} overflow-hidden`} data-search-group="named">
      <div className="flex flex-col gap-0.5 border-b border-border bg-sunken px-4 py-3 sm:px-5">
        <h2 id={`${id}-title`} className="flex flex-wrap items-center gap-2 text-label-lg font-semibold">
          <Tag aria-hidden="true" className="size-4 shrink-0 text-accent" />
          {t('specs.search.named.title')}{' '}
          <span className="rounded-md bg-background px-1.5 py-0.5 text-caption font-medium text-muted-foreground">({formatNumber(things.length)})</span>
        </h2>
        <p className="text-label-sm text-muted-foreground">{t('specs.search.named.note')}</p>
      </div>
      <ul className="divide-y divide-border">
        {shown.map(thing => (
          <li key={`${thing.kind}:${thing.objectId}`} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 px-4 py-2 hover:bg-fill-hover/50 sm:px-5" data-search-named={thing.kind}>
            <ShellLink href={thing.url} className="min-w-0 rounded-sm text-label font-medium wrap-anywhere underline-offset-4 hover:text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-search-result-link="">
              {thing.key && <><span className="font-mono text-label-sm">{thing.key}</span>{' '}</>}
              {nameAndTell(thing.title, tells.get(thing))}
            </ShellLink>
            <Kind thing={thing} />
            {thing.projectKey && <KeyBadge projectKey={thing.projectKey} />}
            {thing.programme && <span className="inline-flex max-w-full items-center rounded-full bg-accent-tint px-2 py-0.5 text-caption wrap-anywhere text-accent" data-search-programme="">{thing.programme}</span>}
          </li>
        ))}
      </ul>
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="min-h-10 w-full border-t border-border px-4 text-start text-label-sm font-medium text-accent hover:bg-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent sm:px-5"
          data-search-named-more=""
        >
          {t('specs.search.named.more', { count: hidden })}
        </button>
      )}
    </section>
  )
}
