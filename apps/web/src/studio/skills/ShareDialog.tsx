/** Who answers for a skill, and which projects may take it (LIB-2). A project that has it keeps it. */
import { useCallback, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_SKILL_AUDIENCES, STUDIO_SKILL_LIMITS as L, type StudioSkill, type StudioSkillChange, type StudioTextRead } from '@nexgile/platform-client'
import { formatNumber, lowerCase } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { OwnerFields, ownerInput, useOrgPeople, type OwnerDraft } from '../agents/register/dialogs'
import { FOCUS, Problem, Reading } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { useOnce } from '../once'
import { FIELD, LABEL, useStep } from '../release/parts'
import { useUnits } from '../units/Belongs'
import { inUnit } from '../units/UnitFilter'
import { Refused } from './parts'
import { LastChange, sharesTitle } from './same-title'
import { type Sharing, sharingChange } from './sharing'
import { skillProblem } from './skill-words'

type Project = StudioSkill['shares'][number]
const AUDIENCE = { everybody: 'studio.skills.share.everybody', projects: 'studio.skills.share.projects' } as const
/** Projects that the list shows at once. The search finds the others. */
const MOST = 50

const draftOf = ({ skill: { owner } }: StudioSkill): OwnerDraft => ({
  kind: owner === null ? 'nobody' : 'role' in owner ? 'role' : 'person', person: owner !== null && 'person' in owner ? { userId: owner.person.id, displayName: owner.person.name, email: null } : null, role: owner !== null && 'role' in owner ? owner.role : '',
})

function Projects({ client, unit, chosen, onChange, disabled }: { client: StudioClient; unit: StudioSkill['skill']['unit']; chosen: readonly Project[]; onChange(next: Project[]): void; disabled: boolean }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const id = useId()
  const [words, setWords] = useState('')
  const { value, error, again } = useRead(useCallback((signal: AbortSignal) => client.call('studio.projects.list', { params: { orgId } }, { signal }), [client, orgId]))
  const units = useUnits(client)?.units
  const plain = (text: string) => lowerCase(text.normalize('NFKC'))
  const left = useMemo(() => {
    const taken = new Set(chosen.map((one) => one.id))
    // A skill of a unit is only for the projects there and below
    const all = value?.projects ?? []
    return (unit && units ? inUnit(units, unit.id, all) : all).filter((project) => !taken.has(project.id) && plain(project.title).includes(plain(words.trim())))
  }, [value, chosen, words, unit, units])
  const isShared = useMemo(() => sharesTitle(value?.projects ?? []), [value])
  /** What the list knows of a chosen project, when another one is called the same. */
  const sameName = (id: string) => value?.projects.find((project) => project.id === id && isShared(project))
  if (error !== null) return <Problem error={error} onRetry={again} />
  if (!value) return <Reading text={t('studio.skills.share.reading')} />
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-col gap-1">
        <p id={`${id}-chosen`} className={LABEL}>{t('studio.skills.share.chosen', { count: chosen.length, number: formatNumber(chosen.length) })}</p>
        {chosen.length > 0 && (
          <ul role="list" aria-labelledby={`${id}-chosen`} className="flex max-h-40 min-w-0 flex-wrap gap-1.5 overflow-y-auto" data-share-chosen={chosen.length}>
            {chosen.map((project) => ({ ...project, same: sameName(project.id) })).map(({ same, ...project }) => (
              <li key={project.id} className="inline-flex min-h-8 min-w-0 max-w-full items-center gap-1 rounded-2xl border border-border bg-sunken py-0.5 ps-3 pe-1 text-label-sm">
                <span dir="auto" className="min-w-0 wrap-anywhere">{written(project.title)}{same && <LastChange project={same} />}</span>
                <button type="button" disabled={disabled} onClick={() => onChange(chosen.filter((one) => one.id !== project.id))} aria-label={t('studio.skills.share.takeOut', { project: written(project.title) })} className={`grid size-6 shrink-0 place-items-center rounded-full hover:bg-fill-hover ${FOCUS}`} data-share-out={project.id}><X aria-hidden="true" className="size-3.5" /></button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-find`} className={LABEL}>{t('studio.skills.share.find')}</label>
        <input id={`${id}-find`} type="search" dir="auto" autoComplete="off" value={words} disabled={disabled} onChange={({ target }) => setWords(target.value)} onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }} className={`${FIELD} h-9 w-full`} data-share-find="" />
        {left.length === 0 ? <p className="text-label-sm text-secondary" data-share-none="">{t('studio.skills.share.noneLeft')}</p> : (
          <ul role="list" aria-label={t('studio.skills.share.find')} className="flex max-h-48 min-w-0 flex-col overflow-y-auto rounded-md border border-border" data-share-left={left.length}>
            {left.slice(0, MOST).map((project) => (
              <li key={project.id} className="min-w-0"><button type="button" disabled={disabled || chosen.length >= L.projects} onClick={() => onChange([...chosen, { id: project.id, title: project.title }])} dir="auto" className={`min-h-9 w-full px-3 py-1.5 text-start text-label-sm wrap-anywhere hover:bg-fill-hover focus-visible:ring-inset ${FOCUS}`} data-share-in={project.id}>{written(project.title)}{isShared(project) && <LastChange project={project} />}</button></li>
            ))}
            {left.length > MOST && <li className="px-3 py-1.5 text-label-sm text-secondary">{t('studio.asFile.more', { count: left.length - MOST, number: formatNumber(left.length - MOST) })}</li>}
          </ul>
        )}
      </div>
    </div>
  )
}

export function ShareDialog({ client, of, onClose, onShared }: { client: StudioClient; of: StudioSkill; onClose(): void; onShared(): void }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const { skill } = of
  /** As it was when the person began. The page behind the dialog may show a newer one by now. */
  const [opened] = useState(of)
  const people = useOrgPeople(client, orgId)
  const [owner, setOwner] = useState<OwnerDraft>(() => draftOf(of))
  const [isMissing, setMissing] = useState(false)
  const [audience, setAudience] = useState(skill.audience)
  const [projects, setProjects] = useState<Project[]>(of.shares)
  const [proposed, setProposed] = useState<StudioTextRead | null>(skill.proposed ?? null)
  const id = useId()
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, skillProblem)
  const send = () => {
    const said = ownerInput(owner)
    setMissing(said === undefined)
    if (said === undefined) return
    const params = { orgId, textId: skill.id }
    const isSameOwner = JSON.stringify(said) === JSON.stringify(ownerInput(draftOf(opened)))
    const sharing = ({ skill: { audience, proposed }, shares }: StudioSkill): Sharing => ({ audience, projects: shares.map((one) => one.id), proposed: proposed ?? null })
    void run('share', async () => {
      const wanted: Sharing = { audience, projects: projects.map((one) => one.id), proposed }
      const now = audience === 'projects' ? sharing(await client.call('studio.skills.get', { params, query: {} })).projects : []
      const body: StudioSkillChange = {
        ...(!isSameOwner && { owner: said === null ? null : said.kind === 'person' ? { personId: said.id } : { role: said.name } }),
        ...sharingChange(sharing(opened), wanted, now),
      }
      if (Object.keys(body).length > 0) await once(body, (idempotencyKey) => client.call('studio.skills.change', { params, body }, { idempotencyKey }))
      onShared()
    })
  }
  return (
    <SettingsDialog
      name="studio-skill-share" title={t('studio.skills.share.title', { name: written(skill.title) })} wide="lg" scrollBody busy={busy !== null} onClose={onClose} onSubmit={send}
      actions={<><SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null} data-share-save="">{t('studio.skills.share.save')}</PrimaryButton></>}
    >
      <OwnerFields people={people} value={owner} roles={[]} isMissing={isMissing} disabled={busy !== null} onChange={(next) => { setOwner(next); setMissing(false) }} />
      <fieldset className="flex min-w-0 flex-col gap-2 border-t border-border pt-4" disabled={busy !== null}>
        <legend className={`${LABEL} float-start mb-1 w-full`}>{t('studio.skills.share.who')}</legend>
        {STUDIO_SKILL_AUDIENCES.map((one) => (
          <label key={one} className="flex min-h-7 min-w-0 items-center gap-2 text-label-sm">
            <input type="radio" name="skill-audience" value={one} checked={audience === one} onChange={() => setAudience(one)} className="size-4 shrink-0" data-share-audience={one} />{one === 'everybody' && skill.unit ? t('studio.skills.share.everybodyIn', { unit: written(skill.unit.name) }) : t(AUDIENCE[one])}
          </label>
        ))}
      </fieldset>
      {audience === 'projects' && <Projects client={client} unit={skill.unit} chosen={projects} onChange={setProjects} disabled={busy !== null} />}
      {audience === 'everybody' && (
        <div className="flex min-w-0 flex-col gap-1 border-t border-border pt-4">
          <label htmlFor={`${id}-proposed`} className={LABEL}>{t('studio.skills.share.proposed')}</label>
          <select
            id={`${id}-proposed`} value={proposed ?? ''} disabled={busy !== null} aria-describedby={`${id}-proposed-hint`} className={`${FIELD} h-10`} data-share-proposed=""
            onChange={({ target: { value } }) => setProposed(value === '' ? null : (value as StudioTextRead))}
          >
            <option value="">{t('studio.skills.share.proposed.no')}</option>
            <option value="always">{t('studio.skills.share.proposed.always')}</option>
            <option value="when_needed">{t('studio.skills.share.proposed.whenNeeded')}</option>
          </select>
          <p id={`${id}-proposed-hint`} className="text-label-sm text-secondary">{t('studio.skills.share.proposed.hint')}</p>
        </div>
      )}
      <p className="text-label-sm text-secondary">{t('studio.skills.share.about')}</p>
      <Refused error={error} />
    </SettingsDialog>
  )
}
