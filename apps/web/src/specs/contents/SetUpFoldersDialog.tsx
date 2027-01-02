/**
 * DOC-7: **Set up folders** (docs/specs/spec-folders.md): a starting structure for the specification, chosen from those of a product that begins
 * and those of one that exists, with a preview of the folders and of what goes into each. Nothing changes before **Create**; the team
 * renames, moves and deletes afterwards as it likes. Somebody who would rather say it in words asks the agent for a proposal.
 */
import { useEffect, useId, useMemo, useRef, useState, type ComponentType, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot, FilePlus2, FileText, Folder, FolderPlus } from 'lucide-react'
import { SPEC_CONTENTS_LIMITS, type SpecFolder } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog, type SettingsDialogProps } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { SPECS_AREA, SPECS_LABEL } from '../components/specs-styles'
import type { PartItem } from './model'
import { arrangeBodies, linesLeftOut, linesOf, NAMED_STRUCTURES, planStructure, STRUCTURES, thereAlready, withoutFolders, type StructureId, type StructureInput } from './structures'
import type { ContentsActions } from './useContents'
import { useSending } from './useSending'

/** Literal keys, so that the i18n checks find them. */
const WORDS: Record<StructureId, { title: string; text: string; names?: string; start?: string }> = {
  parts: { title: 'specs.contents.setUp.parts.title', text: 'specs.contents.setUp.parts.text', names: 'specs.contents.setUp.parts.names', start: 'specs.contents.setUp.parts.start' },
  requirements: { title: 'specs.contents.setUp.requirements.title', text: 'specs.contents.setUp.requirements.text', names: 'specs.contents.setUp.parts.names', start: 'specs.contents.setUp.parts.start' },
  releases: { title: 'specs.contents.setUp.releases.title', text: 'specs.contents.setUp.releases.text', names: 'specs.contents.setUp.releases.names', start: 'specs.contents.setUp.releases.start' },
  features: { title: 'specs.contents.setUp.features.title', text: 'specs.contents.setUp.features.text' },
  repositories: { title: 'specs.contents.setUp.repositories.title', text: 'specs.contents.setUp.repositories.text' },
  replacement: { title: 'specs.contents.setUp.replacement.title', text: 'specs.contents.setUp.replacement.text', names: 'specs.contents.setUp.replacement.names', start: 'specs.contents.setUp.replacement.start' },
}
const NEW: readonly StructureId[] = STRUCTURES.filter((s) => s === 'parts' || s === 'requirements' || s === 'releases')
const EXISTING: readonly StructureId[] = STRUCTURES.filter((s) => !NEW.includes(s))
/** Specs that make a project one that exists: from then on the structures made from them come first. */
const MANY_SPECS = 5

export interface SetUpFoldersDialogProps {
  folders: readonly SpecFolder[]
  items: readonly PartItem[]
  /** Null while they are read, or could not be: their structures are not offered then. */
  features: StructureInput['features'] | null
  repositories: StructureInput['repositories'] | null
  /** Says which of the two could not be read, with Retry. */
  unread?: ReactNode
  mayCreate: boolean
  actions: Pick<ContentsActions, 'arrange'>
  /** Opens the chat with the request for a proposal; absent where the agent is not offered. */
  onAskAgent?: (() => void) | undefined
  onClose(): void
  onDone(): void
  /** The dialog around it; the tests render without the browser's own. */
  Frame?: ComponentType<SettingsDialogProps>
}

export function SetUpFoldersDialog({ folders, items, features, repositories, unread, mayCreate, actions, onAskAgent, onClose, onDone, Frame = SettingsDialog }: SetUpFoldersDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const specs = items.filter((i) => i.spec).length
  const [chosen, setChosen] = useState<StructureId | null>(null)
  const [typed, setTyped] = useState<Partial<Record<StructureId, string>>>({})
  const [everything, setEverything] = useState(false)
  const [start, setStart] = useState(false)
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set())
  const key = useRef(crypto.randomUUID())
  const radio = useRef<HTMLInputElement>(null)
  const { busy, problem, run } = useSending()

  const loose = useMemo(() => items.filter((i) => i.folderId === null), [items])
  const takes = everything ? items : loose
  const namesOf = (structure: StructureId): string => typed[structure] ?? (WORDS[structure].start ? t(WORDS[structure].start) : '')
  const planOf = (structure: StructureId) => planStructure({ structure, names: namesOf(structure), items: takes, features: features ?? [], repositories: repositories ?? [] }, t)
  // the structures made from what there is are offered when there is something to make them from, whatever is chosen below
  const offered = (structure: StructureId) => NAMED_STRUCTURES.has(structure) || planStructure({ structure, names: '', items, features: features ?? [], repositories: repositories ?? [] }, t).length > 0
  // while that is read, or could not be, nobody knows that there is nothing
  const isUnknown = (structure: StructureId) => (structure === 'features' && features === null) || (structure === 'repositories' && repositories === null)
  const groups = specs >= MANY_SPECS ? [{ heading: 'specs.contents.setUp.forExisting', of: EXISTING }, { heading: 'specs.contents.setUp.forNew', of: NEW }] : [{ heading: 'specs.contents.setUp.forNew', of: NEW }, { heading: 'specs.contents.setUp.forExisting', of: EXISTING }]
  // what the project has decides, else the one that fits most products
  const structure = chosen ?? (['features', 'repositories'] as const).find((s) => specs >= MANY_SPECS && offered(s)) ?? 'parts'

  // The keyboard goes with the choice: Enter makes what is chosen, not what the focus was left on
  useEffect(() => {
    const held = document.activeElement
    if (held instanceof HTMLInputElement && held !== radio.current && held.name === radio.current?.name) radio.current.focus()
  }, [structure])

  const full = planOf(structure)
  const pathOf = (i: number): string => (full[i]!.parent === null ? '' : `${pathOf(full[i]!.parent!)}\n`) + full[i]!.name.toLowerCase()
  const out = new Set(full.flatMap((_, i) => (left.has(`${structure}\n${pathOf(i)}`) ? [i] : [])))
  const isOut = (i: number): boolean => out.has(i) || (full[i]!.parent !== null && isOut(full[i]!.parent!))
  const plan = withoutFolders(full, out)
  const there = thereAlready(full, folders)
  const bodies = arrangeBodies(plan, folders, start && mayCreate ? items.map((i) => i.title) : null)
  const made = thereAlready(plan, folders).filter((f) => f === null).length
  const placed = bodies.reduce((n, b) => n + b.folders.reduce((m, f) => m + f.entries.length, 0), 0)
  const started = bodies.reduce((n, b) => n + b.folders.reduce((m, f) => m + f.specs.length, 0), 0)
  const placedIds = new Set(plan.flatMap((f) => f.items.map((i) => i.id)))
  const stay = loose.filter((i) => !placedIds.has(i.id)).length
  const nothing = made === 0 && placed === 0 && started === 0
  const names = WORDS[structure].names
  const leftOut = names ? linesLeftOut(namesOf(structure), full).length : 0

  /** What the project has may be read only now: from the first thing somebody does here, it no longer changes the choice under their hands. */
  const keep = () => setChosen((before) => before ?? structure)

  function submit(event: FormEvent) {
    event.preventDefault()
    if (nothing) return
    keep()
    void run(async () => {
      for (const [i, body] of bodies.entries()) await actions.arrange(body, `${key.current}-${i}`)
    }, onDone)
  }
  /** Another request than the one that was refused is a request of its own. */
  const change = (what: () => void) => {
    key.current = crypto.randomUUID()
    keep()
    what()
  }

  return (
    <Frame
      name="set-up-folders"
      wide="xl"
      scrollBody
      title={t('specs.contents.setUp.title')}
      description={t('specs.contents.setUp.description')}
      busy={busy}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          {onAskAgent && (
            <SecondaryButton className="mr-auto gap-2" onClick={onAskAgent} disabled={busy} data-set-up-ask="">
              <Bot aria-hidden="true" className="size-4 shrink-0" />
              {t('specs.contents.setUp.ask')}
            </SecondaryButton>
          )}
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || nothing} aria-disabled={busy || nothing} data-set-up-create="">
            {made > 0 ? t('specs.contents.setUp.create', { count: made }) : t('specs.contents.setUp.apply')}
          </PrimaryButton>
        </>
      }
    >
      <div className="grid min-w-0 gap-5 md:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-4">
          {groups.map(({ heading, of }) => (
            <fieldset key={heading} className="flex min-w-0 flex-col gap-1.5" disabled={busy}>
              <legend className={`${SPECS_LABEL} mb-1.5`}>{t(heading)}</legend>
              {of.map((s) => {
                const may = offered(s)
                return (
                  <label
                    key={s}
                    className={`flex min-w-0 items-start gap-2.5 rounded-lg border px-3 py-2 ${structure === s ? 'border-accent bg-accent/5' : 'border-border'} ${may ? 'cursor-pointer hover:bg-fill-hover' : 'opacity-60'} has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent`}
                    data-structure-choice={s}
                  >
                    <input ref={structure === s ? radio : undefined} type="radio" name={`${id}-structure`} value={s} checked={structure === s} disabled={!may} onChange={() => change(() => setChosen(s))} className="mt-0.5 size-4 shrink-0 accent-accent" />
                    <span className="flex min-w-0 flex-col">
                      <span className="break-words text-label-sm font-medium">{t(WORDS[s].title)}</span>
                      <span className="break-words text-label-sm text-foreground/70">{t(may || isUnknown(s) ? WORDS[s].text : s === 'features' ? 'specs.contents.setUp.features.none' : 'specs.contents.setUp.repositories.none')}</span>
                    </span>
                  </label>
                )
              })}
            </fieldset>
          ))}
          {unread}
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          {names && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-names`} className={SPECS_LABEL}>{t(names)}</label>
              <textarea id={`${id}-names`} rows={4} maxLength={6_000} value={namesOf(structure)} disabled={busy} aria-describedby={`${id}-names-hint`} onFocus={keep} onChange={(event) => change(() => setTyped({ ...typed, [structure]: event.target.value }))} className={SPECS_AREA} data-set-up-names="" />
              <p id={`${id}-names-hint`} className="text-label-sm text-foreground/70">{t('specs.contents.setUp.namesHint', { count: linesOf(namesOf(structure)).length })}</p>
            </div>
          )}
          {folders.length > 0 && items.length > loose.length && (
            <label className="flex items-start gap-2 text-label-sm">
              <input type="checkbox" checked={everything} disabled={busy} onChange={(event) => change(() => setEverything(event.target.checked))} className="mt-0.5 size-4 shrink-0 accent-accent" data-set-up-everything="" />
              {t('specs.contents.setUp.everything', { count: items.length - loose.length })}
            </label>
          )}
          {mayCreate && NAMED_STRUCTURES.has(structure) && (
            <label className="flex items-start gap-2 text-label-sm">
              <input type="checkbox" checked={start} disabled={busy} onChange={(event) => change(() => setStart(event.target.checked))} className="mt-0.5 size-4 shrink-0 accent-accent" data-set-up-start="" />
              {t('specs.contents.setUp.startSpecs')}
            </label>
          )}
          <section aria-labelledby={`${id}-preview`} className="flex min-w-0 flex-col gap-1.5">
            <h3 id={`${id}-preview`} className={SPECS_LABEL}>{t('specs.contents.setUp.preview')}</h3>
            <ul className="flex max-h-[26rem] min-w-0 flex-col gap-1.5 overflow-auto rounded-lg border border-border bg-foreground/[0.02] p-2 text-label-sm" tabIndex={0} aria-labelledby={`${id}-preview`} data-set-up-preview="">
              {full.map((folder, i) => {
                const level = levelOf(full, i)
                const isLeft = isOut(i)
                const starts = !isLeft && bodies[0]?.folders[indexIn(full, out, i)]?.specs[0]?.name
                return (
                  <li key={`${structure}-${i}`} className="flex min-w-0 flex-col gap-0.5" style={{ paddingInlineStart: `${level * 1.25}rem` }} data-planned-folder={folder.name} data-planned-level={level} data-planned-left={isLeft ? '' : undefined}>
                    <label className="flex min-w-0 items-start gap-1.5">
                      <input
                        type="checkbox"
                        checked={!isLeft}
                        disabled={busy || (folder.parent !== null && isOut(folder.parent))}
                        onChange={(event) =>
                          change(() => {
                            const next = new Set(left)
                            if (event.target.checked) next.delete(`${structure}\n${pathOf(i)}`)
                            else next.add(`${structure}\n${pathOf(i)}`)
                            setLeft(next)
                          })
                        }
                        className="mt-0.5 size-4 shrink-0 accent-accent"
                      />
                      {there[i] ? <Folder aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-foreground/60" /> : <FolderPlus aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent" />}
                      <span className={`min-w-0 break-words ${isLeft ? 'text-foreground/65 line-through' : ''}`}>
                        <span className="font-medium">{folder.name}</span>
                        {there[i] && <span className="text-foreground/65"> {t('specs.contents.setUp.there')}</span>}
                        {folder.description && <span className="block text-foreground/70">{folder.description}</span>}
                      </span>
                    </label>
                    {!isLeft && (folder.items.length > 0 || starts) && (
                      <ul className="flex min-w-0 flex-col gap-0.5 ps-12">
                        {folder.items.slice(0, SHOWN_ITEMS).map((item) => (
                          <li key={item.id} className="flex min-w-0 items-start gap-1.5" data-planned-item={item.id}>
                            <FileText aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-foreground/60" />
                            <span className="min-w-0 break-words">{item.title}</span>
                          </li>
                        ))}
                        {folder.items.length > SHOWN_ITEMS && <li className="ps-5 text-foreground/70">{t('specs.contents.setUp.more', { count: folder.items.length - SHOWN_ITEMS })}</li>}
                        {starts && (
                          <li className="flex min-w-0 items-start gap-1.5" data-planned-spec={starts}>
                            <FilePlus2 aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-accent" />
                            <span className="min-w-0 break-words">{starts} <span className="text-foreground/65">{t('specs.contents.setUp.newSpec')}</span></span>
                          </li>
                        )}
                      </ul>
                    )}
                  </li>
                )
              })}
            </ul>
            <p aria-live="polite" className="text-label-sm text-foreground/70" data-set-up-counts="">
              {nothing
                ? t('specs.contents.setUp.nothing')
                : [t('specs.contents.setUp.madeCount', { count: made }), ...(placed > 0 ? [t('specs.contents.setUp.placedCount', { count: placed })] : []), ...(started > 0 ? [t('specs.contents.setUp.startedCount', { count: started })] : []), ...(stay > 0 ? [t('specs.contents.setUp.stayCount', { count: stay })] : [])].join(' · ')}
            </p>
            {leftOut > 0 && <p role="status" className="text-label-sm text-foreground" data-set-up-left-out={leftOut}>{t('specs.contents.setUp.leftOut', { count: leftOut, max: SPEC_CONTENTS_LIMITS.arrangeFolders })}</p>}
          </section>
          <SpecsProblemNotice problem={problem} />
        </div>
      </div>
    </Frame>
  )
}

const SHOWN_ITEMS = 8
const levelOf = (plan: readonly { parent: number | null }[], i: number): number => (plan[i]!.parent === null ? 0 : 1 + levelOf(plan, plan[i]!.parent!))
/** Where the folder `i` of the full plan is in the one without those that were taken out. */
function indexIn(full: readonly { parent: number | null }[], out: ReadonlySet<number>, i: number): number {
  const gone = (at: number): boolean => out.has(at) || (full[at]!.parent !== null && gone(full[at]!.parent!))
  let n = 0
  for (let at = 0; at < i; at++) if (!gone(at)) n++
  return n
}
