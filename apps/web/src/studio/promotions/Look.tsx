/** All of what a branch would change in another one (BLD-9): in words, in the picture and in the files, each with an address of its own. The panel beside the list says the first of it. */
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { bytesOfWords, type PackageFiles } from '@nexgile/agent-spec/files'
import type { StudioComparison, StudioPromotionLook } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { ShellLink } from '../../shell/ShellLink'
import { FORMS, type FilePair, type Form, type Place, type Side, type TitlesOf } from '../changes/comparison'
import { FileChooser, OneFile } from '../changes/InFiles'
import { PictureOfBoth, sideOf, type BothSides } from '../changes/InPicture'
import { InWords, talkOf } from '../changes/InWords'
import { Problem, Reading } from '../changes/parts'
import { useRead, type Answer } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { CARD } from '../layout'
import { appsOf } from '../project/apps'
import { studioProblem } from '../studio-errors'
import { wordsOf, type Body, type Params } from './use-look'
import { bringPath, type BringPlace } from './words'

const LABELS: Readonly<Record<Form, string>> = { words: 'studio.changes.form.words', picture: 'studio.changes.form.picture', files: 'studio.changes.form.files' }
export const formOf = (query: URLSearchParams): Form | null => FORMS.find((form) => form === query.get('show')) ?? null

export interface LookProps {
  client: StudioClient
  params: Params
  orgSlug: string
  /** What the address says beside `show`: into which branch, or which one that is there. */
  at: Pick<BringPlace, 'into' | 'bring'>
  form: Form
  query: URLSearchParams
  look: StudioPromotionLook
  compared: Answer<StudioComparison>
  body: Body
  titles: TitlesOf
  /** The project whose page is open, when what comes is of another branch (`params`). */
  page?: string
}

export function Look({ client, params, orgSlug, at, form, query, look, compared, body, titles, page }: LookProps) {
  const { t } = useTranslation()
  const projectId = page ?? params.projectId
  const { into = null, bring = null } = at
  const pathOf = useCallback(({ form: next, file = null, line = null, side = null, workflow = null, step = null }: Partial<Place>) => bringPath(orgSlug, projectId, { into, bring, show: next ?? form, file, line, side, workflow, step }), [orgSlug, projectId, into, bring, form])
  const { value: comparison, error, again } = compared
  const talk = useMemo(() => comparison && talkOf(comparison, pathOf), [comparison, pathOf])
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
    heading.current?.scrollIntoView({ block: 'start' })
  }, [])
  const { source, target, files } = look
  const line = Number(query.get('line'))
  const side: Side = query.get('side') === 'before' ? 'before' : 'after'
  const isTooLarge = error !== null && studioProblem(error).key === 'studio.changes.note.tooLarge'
  return (
    <section className={CARD} aria-labelledby={`look-${projectId}`} data-look={form} data-ready={comparison ? '' : undefined}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id={`look-${projectId}`} ref={heading} tabIndex={-1} dir="auto" className="min-w-0 text-label-lg font-semibold outline-none wrap-anywhere">{t('studio.promotions.look.title', { target: target.name, source: source.name })}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <nav aria-label={t('studio.changes.form.label')} className="flex rounded-md border border-border p-0.5">
            {FORMS.map((name) => <ShellLink key={name} href={pathOf({ form: name })} aria-current={name === form ? 'page' : undefined} className={`inline-flex h-7 items-center rounded-md px-2.5 text-label-sm font-medium outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent ${name === form ? 'bg-accent-tint text-accent' : ''}`} data-look-form={name}>{t(LABELS[name])}</ShellLink>)}
          </nav>
          <ShellLink href={bringPath(orgSlug, projectId, at)} aria-label={t('studio.promotions.look.close')} title={t('studio.promotions.look.close')} className="grid size-8 place-items-center rounded-md outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent" data-close-look=""><X aria-hidden="true" className="size-4" /></ShellLink>
        </div>
      </div>
      {form === 'files' ? <FilesOf client={client} params={params} body={body} files={files} file={query.get('file')} wanted={line > 0 ? { side, line } : null} pathOf={pathOf} />
        : isTooLarge ? <p className="text-label" data-too-large="">{t('studio.changes.note.tooLarge')} <ShellLink href={pathOf({ form: 'files' })} className="font-medium text-accent">{t('studio.changes.note.toFiles')}</ShellLink></p>
        : error !== null ? <Problem error={error} onRetry={again} />
        : !comparison || !talk ? <Reading text={t('studio.changes.reading')} />
        : form === 'words' ? <InWords comparison={comparison} talk={talk} titles={titles} />
        : <div className="flex h-[70dvh] min-w-0 flex-col overflow-hidden rounded-lg border border-border max-[50rem]:h-auto"><Picture client={client} params={params} body={body} look={look} comparison={comparison} talk={talk} titles={titles} place={{ workflow: query.get('workflow'), step: query.get('step'), side }} pathOf={pathOf} /></div>}
    </section>
  )
}

const WHAT: Readonly<Record<StudioPromotionLook['files']['first'][number]['change'], FilePair['what']>> = { added: 'new', changed: 'changed', deleted: 'deleted' }

function FilesOf({ client, params, body, files: { total, first }, file, wanted, pathOf }: Pick<LookProps, 'client' | 'params' | 'body'> & { files: StudioPromotionLook['files']; file: string | null; wanted: { side: Side; line: number } | null; pathOf(place: Partial<Place>): string }) {
  const { t } = useTranslation()
  const pairs = useMemo(() => first.map(({ path, change }): FilePair => ({ path, what: WHAT[change] })), [first])
  // both sides of a file come with one answer
  const asked = useRef(new Map<string, ReturnType<typeof wordsOf>>())
  const contentOf = useCallback(async (side: Side, path: string, signal: AbortSignal) => {
    const known = asked.current
    if (!known.has(path)) {
      const words = wordsOf(client, params, body, [path], signal)
      known.set(path, words)
      words.catch(() => known.delete(path))
    }
    return (await known.get(path)!)[side].find((one) => one.path === path)?.content ?? ''
  }, [client, params, body])
  if (pairs.length === 0) return <p className="text-label" data-equal="">{t('studio.changes.note.equal')}</p>
  return (
    <>
      {total > first.length && <p className="text-label-sm text-secondary">{t('studio.promotions.look.firstFiles', { shown: formatNumber(first.length), all: formatNumber(total) })}</p>}
      <FileChooser files={pairs} file={file} pathOf={pathOf}>{(open) => <OneFile key={open.path} file={open} contentOf={contentOf} wanted={file === null ? null : wanted} />}</FileChooser>
    </>
  )
}

function Picture({ client, params, body, look, comparison, ...shared }: Pick<LookProps, 'client' | 'params' | 'body' | 'look'> & { comparison: StudioComparison } & Pick<Parameters<typeof PictureOfBoth>[0], 'talk' | 'titles' | 'place' | 'pathOf'>) {
  const { t } = useTranslation()
  const { orgId } = params
  const { target, source, files } = look
  const read = useCallback(async (signal: AbortSignal): Promise<BothSides> => {
    const names = [...new Set([...comparison.changes.map(({ file }) => file), ...files.first.map(({ path }) => path)])]
    const [whole, changed] = await Promise.all([client.call('studio.versions.package', { params: { orgId, projectId: target.id, version: target.version } }, { signal }), wordsOf(client, params, body, names, signal)])
    const before: PackageFiles = new Map(whole.files.map(({ path, content }) => [path, bytesOfWords(content)]))
    const after = new Map(before)
    for (const path of names) after.delete(path)
    for (const { path, content } of changed.after) after.set(path, bytesOfWords(content))
    const [appsBefore, appsAfter] = await Promise.all([appsOf(before), appsOf(after)])
    return { before: sideOf(before, appsBefore), after: sideOf(after, appsAfter) }
  }, [client, params, orgId, body, target.id, target.version, files, comparison])
  const { value: sides, error, again } = useRead(read)
  const names = useMemo(() => ({ before: t('studio.promotions.look.now', { name: target.name }), after: t('studio.promotions.look.with', { name: target.name, source: source.name }) }), [t, target.name, source.name])
  if (error !== null) return <div className="p-4"><Problem error={error} onRetry={again} /></div>
  if (!sides) return <div className="p-4"><Reading text={t('studio.project.loading')} /></div>
  return <PictureOfBoth sides={sides} changes={comparison.changes} before={target.version} names={names} {...shared} />
}

/** The way into it from a line of the panel. */
export const LookLink = ({ href, name, label }: { href: string; name: Form; label: string }) => {
  const { t } = useTranslation()
  return <ShellLink href={href} aria-label={label} className="inline-flex min-h-8 items-center rounded-md border border-border bg-background px-2.5 text-label-sm font-medium outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent" data-look-at={name}>{t('studio.promotions.look.open')}</ShellLink>
}
