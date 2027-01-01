/**
 * `/o/:orgSlug/studio/programs` (OPN-1, docs/agents/studio-for-programs.md): what a program may do in Studio with a token, what only people do,
 * how a build server sends a package, and the libraries with which a program starts runs (OPN-5). **Make a token** opens the dialog of the account page with the rights that are ticked here; the token
 * belongs to the person, and never does more than they may do themselves.
 *
 * The ticked rights and the open example stand in the address, so that they are still there after a sign-in again and in a second tab. What was
 * typed for a token waits in the tab (`../unsent`): making one needs a recent sign-in, and the dialog is open with it again afterwards.
 */
import { useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Download, FileJson2, KeyRound, LockKeyhole } from 'lucide-react'
import { isProgramLibrary, PROGRAM_LIBRARIES, type ProgramLibrary } from '@nexgile/agent-spec/program-libraries'
import type { StudioScope } from '@nexgile/platform-client'
import { CreateTokenDialog } from '../../account/tokens/CreateTokenDialog'
import { TokenRevealDialog } from '../../account/tokens/TokenRevealDialog'
import { addressWithPlace, isTokenForm, scopeAllowed, type CreatedToken } from '../../account/tokens/token-form'
import { HEADER_ACTION, PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useSetFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { ShellLink } from '../../shell/ShellLink'
import { useShellTitle } from '../../shell/titles'
import { useGap } from '../gaps'
import { CARD, SECTION_TITLE, STUDIO_PAGE } from '../layout'
import { studioPath } from '../paths'
import { saveAs } from '../save-as'
import { keepUnsent, unsentOf } from '../unsent'
import { Checks } from './Checks'
import { Libraries, LibraryVersions } from './Libraries'
import { CODE, CopiedLine, CopyButton, ExampleTabs, LINK, type Copied } from './parts'
import { ANSWER, EXAMPLES, FILES, isExample, OPENAPI_PATH, requestWith, SCRIPT_PATH, studioAddress, VALUES, type Example } from './examples'
import { chosenRights, OPENS, peopleOnly, RIGHTS, rightsInAddress } from './rights'

/** The three columns of the picture; one below the other on a phone. */
const COLUMNS = 'sm:grid sm:grid-cols-[minmax(12rem,1fr)_minmax(0,2fr)_minmax(0,2fr)] sm:gap-x-4'

/** Puts a choice into the address of the page, beside what stands there. */
function putInAddress(name: string, value: string): void {
  const address = new URL(window.location.href)
  address.searchParams.set(name, value)
  window.history.replaceState(window.history.state, '', `${address.pathname}${address.search}${address.hash}`)
}

/** What a token opens, and what it never does. */
export function Rights({ who, isMapOn, chosen, onChoose, tokens }: { who: Parameters<typeof scopeAllowed>[1]; isMapOn: boolean; chosen: readonly StudioScope[]; onChoose(rights: StudioScope[]): void; tokens: ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={`${id}-may`} className={CARD} data-programs-rights={rightsInAddress(chosen)}>
      <div aria-hidden="true" className={`${COLUMNS} hidden border-b border-border px-1 pb-2 text-label-sm font-medium text-secondary`}>
        <span>{t('studio.programs.may')}</span><span>{t('studio.programs.opens.title')}</span><span>{t('studio.programs.people.title')}</span>
      </div>
      <h2 id={`${id}-may`} className={`${SECTION_TITLE} sm:sr-only`}>{t('studio.programs.may')}</h2>
      <div role="group" aria-labelledby={`${id}-may`} className="flex min-w-0 flex-col divide-y divide-border">
        {RIGHTS.map((right) => {
          const { scope } = right
          const isAllowed = scopeAllowed(right, who)
          const box = `${id}-${scope}`
          return (
            <label key={scope} htmlFor={box} className={`${COLUMNS} block min-w-0 rounded-md px-1 py-3 text-label ${isAllowed ? 'cursor-pointer hover:bg-fill-hover' : 'cursor-not-allowed text-secondary'}`} data-programs-right={scope}>
              <span className="flex min-w-0 items-start gap-2">
                <input
                  id={box} type="checkbox" disabled={!isAllowed} checked={chosen.includes(scope)} aria-labelledby={`${box}-name`} aria-describedby={`${box}-opens${isAllowed ? '' : ` ${box}-locked`}`}
                  onChange={(event) => onChoose(event.target.checked ? [...chosen, scope] : chosen.filter((one) => one !== scope))}
                  className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
                />
                <code id={`${box}-name`} dir="ltr" className="min-w-0 font-mono font-semibold wrap-anywhere">{scope}</code>
              </span>
              <span className="block min-w-0 max-sm:ps-6 sm:col-span-2">
                <span id={`${box}-opens`} className="block">{t(OPENS[scope])}</span>
                {!isAllowed && <span id={`${box}-locked`} className="mt-1 flex items-center gap-1 text-label-sm" data-programs-locked=""><LockKeyhole aria-hidden="true" className="size-3.5 shrink-0" />{t('web.apiTokens.create.roleNotAllowed')}</span>}
              </span>
            </label>
          )
        })}
      </div>
      <div className={`${COLUMNS} flex min-w-0 flex-col gap-2 border-t border-border px-1 pt-3`}>
        <div className="min-w-0 sm:col-span-2">
          <h3 id={`${id}-people`} className="text-label font-semibold sm:sr-only">{t('studio.programs.people.title')}</h3>
          <p className="text-label-sm text-secondary">{t('studio.programs.people.text')}</p>
        </div>
        <ul role="list" aria-labelledby={`${id}-people`} className="flex min-w-0 flex-wrap gap-1.5">
          {peopleOnly(isMapOn).map(([why, key]) => <li key={why} className="rounded-full bg-destructive-tint px-2.5 py-0.5 text-label-sm font-medium text-destructive wrap-anywhere" data-programs-people={why}>{t(key)}</li>)}
        </ul>
      </div>
      <p className="border-t border-border px-1 pt-3 text-label-sm text-secondary">{t('studio.programs.yours')} {tokens}</p>
    </section>
  )
}

const NAMES: Readonly<Record<Example, string>> = {
  request: 'studio.programs.build.request',
  script: 'studio.programs.build.script',
  github: 'studio.programs.build.github',
  gitlab: 'studio.programs.build.gitlab',
  azure: 'studio.programs.build.azure',
}

/** One of the values that a build server has to know, with what it is. */
function Value({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2">
      <dt className="w-36 shrink-0"><code dir="ltr" className="font-mono font-medium">{name}</code></dt>
      <dd className="min-w-0 flex-1 basis-64">{children}</dd>
    </div>
  )
}

/** What to do with a file: where it goes, and what it needs to know. */
function Steps({ example, address, onOpen, copied, onCopied }: { example: Exclude<Example, 'request'>; address: string; onOpen(example: Example): void; copied: Copied; onCopied(copied: Copied): void }) {
  const { t } = useTranslation()
  return (
    <ol className="flex min-w-0 list-decimal flex-col gap-2 ps-5 text-label-sm leading-relaxed marker:font-semibold marker:text-accent" data-programs-steps={example}>
      {example !== 'script' && (
        <li>
          {t('studio.programs.build.putScript')} <code dir="ltr" className="font-mono wrap-anywhere">{SCRIPT_PATH}</code>.{' '}
          <button type="button" onClick={() => onOpen('script')} className={LINK} data-programs-to-script="">{t('studio.programs.build.toScript')}</button>
        </li>
      )}
      <li>{t('studio.programs.build.putFile')} <code dir="ltr" className="font-mono wrap-anywhere">{FILES[example].path}</code>.</li>
      <li>
        {t('studio.programs.build.values')}
        <dl className="mt-2 flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border">
          <Value name={VALUES.address}>
            <span className="flex min-w-0 flex-wrap items-center justify-between gap-2"><code dir="ltr" className="min-w-0 font-mono wrap-anywhere" data-programs-address="">{address}</code><CopyButton text={address} name="address" label={t('studio.programs.build.copyAddress')} copied={copied} onCopied={onCopied} /></span>
          </Value>
          <Value name={VALUES.project}>{t('studio.programs.build.project')}</Value>
          <Value name={VALUES.token}>{t('studio.programs.build.token')}</Value>
        </dl>
      </li>
    </ol>
  )
}

export function BuildServer({ address, open, onOpen }: { address: string; open: Example; onOpen(example: Example): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [copied, setCopied] = useState<Copied>(null)
  const choose = (example: Example) => {
    setCopied(null)
    onOpen(example)
  }
  const file = open === 'request' ? null : FILES[open]
  const text = file ? file.text : requestWith(address)
  const name = file ? file.path : t('studio.programs.build.theRequest')
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-programs-build={open}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id={`${id}-title`} className={SECTION_TITLE}>{t('studio.programs.build.title')}</h2>
        <a href={OPENAPI_PATH} target="_blank" rel="noreferrer" className={LINK} data-programs-openapi=""><FileJson2 aria-hidden="true" className="size-4 shrink-0" />{t('studio.programs.build.openapi')}<span className="sr-only"> {t('studio.programs.build.newTab')}</span></a>
      </div>
      <p className="text-label-sm text-secondary">{t('studio.programs.build.text')}</p>
      <ExampleTabs id={id} names={EXAMPLES} open={open} onOpen={choose} nameOf={(example) => t(NAMES[example])} />
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${open}`} className="flex min-w-0 flex-col gap-3">
        {open === 'request' ? <p className="text-label-sm">{t('studio.programs.build.requestText')}</p> : <Steps example={open} address={address} onOpen={(next) => { choose(next); document.getElementById(`${id}-tab-${next}`)?.focus() }} copied={copied} onCopied={setCopied} />}
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <p id={`${id}-name`} dir={file ? 'ltr' : undefined} className={`min-w-0 text-label-sm font-medium wrap-anywhere ${file ? 'font-mono' : ''}`}>{name}</p>
          <div className="flex min-w-0 flex-wrap gap-2">
            <CopyButton text={text} name="text" label={t('studio.programs.build.copyThis', { name })} copied={copied} onCopied={setCopied} />
            {file && (
              <SecondaryButton onClick={() => saveAs(new Blob([file.text], { type: 'text/plain' }), file.path.split('/').at(-1)!)} aria-label={t('studio.programs.build.downloadThis', { name })} className="min-h-9 shrink-0 gap-1.5" data-programs-download="">
                <Download aria-hidden="true" className="size-4 shrink-0" />{t('studio.programs.build.download')}
              </SecondaryButton>
            )}
          </div>
        </div>
        <pre key={open} dir="ltr" tabIndex={0} role="region" aria-labelledby={`${id}-name`} className={`${CODE} max-h-[32rem]`} data-programs-text=""><code>{text}</code></pre>
        {open === 'request' && (
          <>
            <p id={`${id}-answer`} className="text-label-sm font-medium">{t('studio.programs.build.answer')}</p>
            <pre dir="ltr" tabIndex={0} role="region" aria-labelledby={`${id}-answer`} className={CODE} data-programs-answer=""><code>{ANSWER}</code></pre>
          </>
        )}
        <CopiedLine copied={copied} />
      </div>
    </section>
  )
}

export default function ProgramsPage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const hasMemory = useGap('mem', org.orgId)
  const isMapOn = useSetFlag('cloud.company_map', org.orgId)
  const heading = usePageHeadingFocus()
  useShellTitle('studio.programs.title')
  const [rights, setRights] = useState(() => chosenRights(window.location.search, org))
  const [open, setOpen] = useState<Example>(() => {
    const named = new URLSearchParams(window.location.search).get('example')
    return isExample(named) ? named : EXAMPLES[0]
  })
  const [library, setLibrary] = useState<ProgramLibrary>(() => {
    const named = new URLSearchParams(window.location.search).get('library')
    return isProgramLibrary(named) ? named : PROGRAM_LIBRARIES[0]
  })
  const unsent = `programs-token.${org.orgId}`
  const [typed, setTyped] = useState(() => unsentOf(unsent, isTokenForm))
  const [isMaking, setIsMaking] = useState(typed !== null)
  const [made, setMade] = useState<CreatedToken | null>(null)
  const makeButton = useRef<HTMLButtonElement>(null)
  const closeForm = () => {
    keepUnsent(unsent, null)
    setTyped(null)
    setIsMaking(false)
  }
  const chosen = rights.filter((scope) => chosenRights(`?rights=${rightsInAddress(rights)}`, org).includes(scope))
  return (
    <div className={STUDIO_PAGE} data-studio-programs="" data-ready="">
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioPath(org.slug)} className={PROJECT_BACK}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.project.back')}</ShellLink>
        <div className="flex w-full min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
          <div className="flex min-w-0 max-w-5xl flex-col gap-1">
            <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.programs.title')}</h1>
            <p className={PAGE_DESCRIPTION}>{t('studio.programs.intro')}</p>
          </div>
          <PrimaryButton ref={makeButton} onClick={() => setIsMaking(true)} className={HEADER_ACTION} data-programs-make=""><KeyRound aria-hidden="true" className="size-4 shrink-0" />{t('studio.programs.make')}</PrimaryButton>
        </div>
      </header>
      <div className="grid min-w-0 items-start gap-4 sm:gap-6 xl:grid-cols-[minmax(0,13fr)_minmax(0,7fr)]">
        <div className="flex min-w-0 flex-col gap-4 sm:gap-6">
          <Rights
            who={org} isMapOn={isMapOn} chosen={chosen}
            onChoose={(next) => {
              setRights(next)
              putInAddress('rights', rightsInAddress(next))
            }}
            tokens={<ShellLink href={addressWithPlace({ pathname: '/account/api-tokens', search: '', hash: '' }, org.orgId)} className={LINK} data-programs-tokens="">{t('studio.programs.tokens')}</ShellLink>}
          />
          <BuildServer
            address={studioAddress(window.location.origin, org.orgId)} open={open}
            onOpen={(example) => {
              setOpen(example)
              putInAddress('example', example)
            }}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-4 sm:gap-6">
          <Libraries
            open={library} hasMemory={hasMemory}
            onOpen={(next) => {
              setLibrary(next)
              putInAddress('library', next)
            }}
          />
          <LibraryVersions />
          <Checks />
        </div>
      </div>
      {isMaking && (
        <CreateTokenDialog
          orgId={org.orgId} who={org} scopes={RIGHTS} chosen={chosen} typed={typed} onTyped={(values) => keepUnsent(unsent, values)} onClose={closeForm}
          onCreated={(answer) => {
            closeForm()
            setMade(answer)
          }}
        />
      )}
      {made && (
        <TokenRevealDialog
          token={made.token} name={made.apiToken.name}
          onClose={() => {
            // The token leaves the state of the page with the dialog
            setMade(null)
            makeButton.current?.focus()
          }}
        />
      )}
    </div>
  )
}
