/**
 * **Mainframe files** on the Repositories tab of a project's settings (CIX-9): the EBCDIC code page of a connected
 * repository, or none. The code index works out every other character set from a file's bytes. EBCDIC has a page for each
 * country that differs in a few characters, so a person who knows where the files come from names it.
 *
 * A choice is saved with a button, because each one makes the workspaces read files again.
 */
import { useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { CODE_PAGES, type CodePage, type SpecProjectRepository } from '@nexgile/platform-client'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { useFlag } from '../../shell/flags'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { SpecsProblemNotice } from './parts'
import { PROJECT_SETTINGS_SECTION } from './ProjectSettingsParts'

export const CODE_FILES_FLAG = 'specs.code_files'

/** Where a page is used, by the page without the euro sign. */
const REGION_KEYS = {
  ibm037: 'specs.codePage.region.america',
  ibm273: 'specs.codePage.region.german',
  ibm277: 'specs.codePage.region.danishNorwegian',
  ibm278: 'specs.codePage.region.finnishSwedish',
  ibm280: 'specs.codePage.region.italian',
  ibm284: 'specs.codePage.region.spanish',
  ibm285: 'specs.codePage.region.uk',
  ibm297: 'specs.codePage.region.french',
  ibm500: 'specs.codePage.region.international',
  ibm1047: 'specs.codePage.region.unix',
} as const
type Plain = keyof typeof REGION_KEYS

/** The pages that have the euro sign in the place of another character, with the page each was made from. */
const WITH_EURO: Partial<Record<CodePage, Plain>> = {
  ibm1140: 'ibm037', ibm1141: 'ibm273', ibm1142: 'ibm277', ibm1143: 'ibm278', ibm1144: 'ibm280',
  ibm1145: 'ibm284', ibm1146: 'ibm285', ibm1147: 'ibm297', ibm1148: 'ibm500',
}

export const codePageName = (page: CodePage): string => `IBM-${page.slice(3)}`

export function codePageRegion(page: CodePage): { key: 'specs.codePage.option' | 'specs.codePage.optionEuro'; regionKey: (typeof REGION_KEYS)[Plain] } {
  const from = WITH_EURO[page]
  return from ? { key: 'specs.codePage.optionEuro', regionKey: REGION_KEYS[from] } : { key: 'specs.codePage.option', regionKey: REGION_KEYS[page as Plain] }
}

interface Props {
  orgId: string
  projectId: string
  client: Pick<SpecsClient, 'call'>
}

function RepositoryCodePage({ orgId, projectId, repository, client, on }: Props & { repository: SpecProjectRepository; on: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const select = useRef<HTMLSelectElement>(null)
  const saving = useRef(false)
  const [saved, setSaved] = useState<CodePage | null>(repository.codePage ?? null)
  const [chosen, setChosen] = useState(saved)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)

  async function save(event: FormEvent) {
    event.preventDefault()
    if (saving.current || chosen === saved) return
    saving.current = true
    setBusy(true)
    setProblem(null)
    try {
      const next = await client.call('specs.codePage.set', { params: { orgId, projectId, repositoryId: repository.id }, body: { codePage: chosen } })
      setSaved(next.codePage)
      setChosen(next.codePage)
      setDone(true)
      // the button goes away with the change
      select.current?.focus()
    } catch (error) {
      setProblem(specsProblem(error))
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  return (
    <form noValidate onSubmit={event => void save(event)} className="flex min-w-0 flex-col gap-1.5" data-code-page-of={repository.fullName}>
      <label htmlFor={`${id}-page`} className="min-w-0 break-all font-mono text-label-sm font-medium">
        <span className="sr-only">{t('specs.codePage.label')} </span>
        {repository.fullName}
      </label>
      <div className="flex min-w-0 flex-wrap gap-2">
        <select
          ref={select}
          id={`${id}-page`}
          value={chosen ?? ''}
          // the select stays on while its choice is saved: turning it off would take the focus from it
          disabled={!on}
          aria-disabled={busy || undefined}
          onChange={(event) => {
            if (saving.current) return
            setChosen(CODE_PAGES.find(page => page === event.target.value) ?? null)
            setDone(false)
            setProblem(null)
          }}
          // on a narrow screen the name of a page takes two or three lines
          className="min-h-9 min-w-0 max-w-full flex-1 basis-48 rounded-md border border-border bg-background px-2 py-1.5 text-label-sm"
          data-code-page-select=""
        >
          <option value="">{t('specs.codePage.none')}</option>
          {CODE_PAGES.map((page) => {
            const { key, regionKey } = codePageRegion(page)
            return <option key={page} value={page}>{t(key, { page: codePageName(page), region: t(regionKey) })}</option>
          })}
        </select>
        {chosen !== saved && on && <SecondaryButton type="submit" disabled={busy} data-code-page-save="">{t(busy ? 'specs.codePage.saving' : 'specs.codePage.save')}</SecondaryButton>}
      </div>
      <div role="status" data-press-result="" className="empty:hidden" data-code-page-notice="">
        {done && <Notice tone="info">{t(saved ? 'specs.codePage.saved' : 'specs.codePage.savedNone', { name: repository.fullName })}</Notice>}
      </div>
      <SpecsProblemNotice problem={problem} />
    </form>
  )
}

export function CodePagesSetting({ orgId, projectId, repositories, client }: Props & { repositories: readonly SpecProjectRepository[] }) {
  const { t } = useTranslation()
  const id = useId()
  const on = useFlag(CODE_FILES_FLAG, orgId)
  return (
    <section aria-labelledby={`${id}-title`} className={`${PROJECT_SETTINGS_SECTION} @container flex flex-col gap-4`} data-code-pages="">
      <div className="flex flex-col gap-1">
        <h3 id={`${id}-title`} className="text-label font-medium">{t('specs.codePage.title')}</h3>
        <p className="text-label-sm text-foreground/70">{t('specs.codePage.description')}</p>
      </div>
      {!on && <Notice tone="info">{t('specs.codePage.off')}</Notice>}
      {repositories.map(repository => (
        <RepositoryCodePage key={repository.id} orgId={orgId} projectId={projectId} repository={repository} client={client} on={on} />
      ))}
    </section>
  )
}
