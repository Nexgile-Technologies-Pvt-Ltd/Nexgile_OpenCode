/** At which domains people may be asked, and by which packages. Nobody at the beginning. The address of the page has the search in it. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { areaPath } from '../../state/address.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { ListField, ListForm, useIsLong } from '../../ui/ListForm.tsx'
import { visible } from '../../ui/outside.ts'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'
import { done, type Domain, refusal, type RulesPart } from '../rules.ts'
import { Refused } from './Refused.tsx'

const COLUMNS = 'md:grid md:grid-cols-[minmax(0,3fr)_minmax(0,4fr)_minmax(0,5fr)_13rem] md:gap-x-4'
/** More than these do not stand on one screen, so there is a search for them. */
const FEW = 10
/** So many stand there at first: a thousand rows take a slow browser more than a second. */
const FIRST = 50

const hasWords = ({ domain, packages, reason, addedBy }: Domain, search: string): boolean => [domain, ...(packages ?? []), reason, addedBy].some((text) => lookedFor(text).includes(lookedFor(search)))

export function Domains({ area, rules, known, mayChange }: RulesPart) {
  const { t } = useTexts()
  const { address } = useConsole()
  const search = address.query().get('search')?.trim() ?? ''
  const isLong = useIsLong(search !== '' || rules.domains.length > FEW)
  const found = rules.domains.filter((one) => hasWords(one, search))
  const [wanted, setWanted] = useState({ search, most: FIRST })
  const most = wanted.search === search ? wanted.most : FIRST
  const list = useRef<HTMLUListElement>(null)
  // whoever wanted more goes on reading at the first of them, also when the button is gone
  useEffect(() => {
    if (most > FIRST) list.current?.children[most - FIRST]?.querySelector('h3')?.focus()
  }, [most])
  const columns = [t('outside.domain'), t('outside.domain.sees'), t('outside.domain.by')]
  return (
    <section aria-labelledby="outside-domains" className="min-w-0 rounded-lg border bg-paper">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4 pb-2">
        <h2 id="outside-domains" className="text-label-lg font-semibold">
          {t('outside.domains')}
        </h2>
        {mayChange && <Allow area={area} rules={rules} known={known} domain={null} />}
      </div>
      {isLong && (
        <ListForm
          values={{ search }}
          from=""
          found={{ count: Math.min(found.length, most), hasMore: found.length > most, nothing: t('outside.domains.nothing') }}
          send={t('runs.list.find')}
          onSend={({ search = '' }) => address.go(areaPath(area, 'outside') + (search && `?${new URLSearchParams({ search })}`))}
          className="max-w-3xl px-4"
        >
          <ListField label={t('outside.domains.search')} className="min-w-0 flex-1 basis-64">
            <input name="search" type="search" maxLength={200} className={FIELD} />
          </ListField>
        </ListForm>
      )}
      {found.length === 0 ? (
        <p className="px-4 pb-4">{t(rules.domains.length === 0 ? 'outside.domains.none' : 'outside.domains.nothing')}</p>
      ) : (
        <>
          <div aria-hidden className={`hidden border-b border-subtle px-4 pb-2 text-label text-secondary ${COLUMNS}`}>
            {columns.map((column) => (
              <span key={column}>{column}</span>
            ))}
          </div>
          <ul ref={list} className="divide-y divide-subtle">
            {found.slice(0, most).map((one) => (
              <One key={one.domain} area={area} rules={rules} known={known} mayChange={mayChange} domain={one} />
            ))}
          </ul>
          {found.length > most && (
            <div className="border-t border-subtle px-4 py-3">
              <Button onClick={() => setWanted({ search, most: most + FIRST })}>{t('outside.domains.more', { count: found.length - most })}</Button>
            </div>
          )}
        </>
      )}
    </section>
  )
}

function One({ area, rules, known, mayChange, domain: one }: RulesPart & { domain: Domain }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const { domain, packages, reason, addedBy, addedAt } = one
  return (
    <li className={`px-4 py-3 ${COLUMNS}`}>
      <h3 id={id} tabIndex={-1} className="font-semibold break-words">{domain}</h3>
      <dl className="mt-1 space-y-1 md:contents">
        <Cell name={t('outside.domain.sees')}>{packages === null ? t('outside.domain.all') : t('outside.domain.some', { packages: new Intl.ListFormat(language).format(packages) })}</Cell>
        <Cell name={t('outside.domain.by')}>
          {visible(addedBy)}, {momentIn(language, Date.parse(addedAt))}
          <span className="block text-label text-secondary">{visible(reason)}</span>
        </Cell>
      </dl>
      {mayChange && (
        <div className="mt-3 flex flex-wrap gap-3 md:mt-0 md:justify-self-end">
          <Allow area={area} rules={rules} known={known} domain={one} of={id} />
          <ReasonDialog
            label={t('outside.forbid')}
            of={id}
            confirmLook="danger"
            title={t('outside.forbid.title', { domain })}
            confirm={t('outside.forbid.now')}
            reasonLabel={t('box.reason')}
            send={(why) => done(client('outside_rules.forbid_domain', { params: { area, domain }, body: { reason: why } }))}
            failed={(failure) => <Refused failure={failure} />}
            refresh={() => void known.refresh()}
            at={known.at}
            hasArrived={() => !known.data?.domains.some((other) => other.domain === domain)}
            said={() => t('outside.forbid.done', { domain })}
            onDone={() => void known.refresh()}
            goesAway
          >
            <p className="text-label">{t('outside.forbid.more', { domain })}</p>
          </ReasonDialog>
        </div>
      )}
    </li>
  )
}

/** Where the columns have names, the name before a value is there for a screen reader alone. */
function Cell({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-label text-secondary md:sr-only">{name}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  )
}

/** A new domain, or which packages ask at one that is there. */
function Allow({ area, rules, known, domain: before, of }: Omit<RulesPart, 'mayChange'> & { domain: Domain | null; of?: string }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const [domain, setDomain] = useState('')
  const [chosen, setChosen] = useState<readonly string[] | null>(null)
  /** What stood there when the person began: a change by somebody else since then is not overwritten. */
  const [seen, setSeen] = useState<string | null>(null)
  const all = [...new Set([...rules.packages, ...(before?.packages ?? [])])].sort()
  const name = before?.domain ?? domain.trim().toLowerCase()
  const isSame = (one: Domain): boolean => one.domain === name && JSON.stringify(one.packages) === JSON.stringify(chosen && [...chosen].sort())
  return (
    <ReasonDialog
      label={t(before ? 'outside.change' : 'outside.allow')}
      of={of}
      look={before ? 'usual' : 'main'}
      confirmLook="main"
      title={before ? t('outside.change.title', { domain: before.domain }) : t('outside.allow.title')}
      confirm={t(before ? 'outside.change.now' : 'outside.allow.now')}
      reasonLabel={t('box.reason')}
      isForm
      onOpen={() => {
        setDomain('')
        setChosen(before?.packages ?? null)
        setSeen(before?.addedAt ?? null)
      }}
      send={async (reason) => {
        if (name === '') throw refusal('no_domain')
        // none is not the same as all
        if (chosen?.length === 0) throw refusal('no_package')
        await done(client('outside_rules.allow_domain', { params: { area, domain: name }, body: { packages: chosen && [...chosen], seen, reason } }))
      }}
      failed={(failure) => <Refused failure={failure} />}
      refresh={() => void known.refresh()}
      at={known.at}
      hasArrived={() => known.data?.domains.some(isSame) ?? false}
      said={() => t('outside.allow.done', { domain: name })}
      onDone={() => void known.refresh()}
    >
      {before === null && (
        <div>
          <label htmlFor={`${id}-domain`} className="mb-1 block text-label font-medium">
            {t('outside.domain')}
          </label>
          <p id={`${id}-hint`} className="mb-1 text-label text-secondary">
            {t('outside.domain.hint')}
          </p>
          <input id={`${id}-domain`} name="domain" type="text" maxLength={253} inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false} aria-describedby={`${id}-hint`} value={domain} onChange={(event) => setDomain(event.target.value)} className={FIELD} />
        </div>
      )}
      <fieldset className="text-label">
        <legend className="mb-1 font-medium">{t('outside.domain.who')}</legend>
        {[true, false].map((isAll) => (
          <label key={String(isAll)} className="flex min-h-8 items-center gap-2 pointer-coarse:min-h-11">
            <input type="radio" name={`${id}-who`} checked={(chosen === null) === isAll} disabled={!isAll && all.length === 0} onChange={() => setChosen(isAll ? null : [])} />
            {t(isAll ? 'outside.domain.all' : 'outside.domain.these')}
          </label>
        ))}
        {chosen !== null && (
          <div className="ms-6">
            {all.map((one) => (
              <label key={one} className="flex min-h-8 items-center gap-2 break-words pointer-coarse:min-h-11">
                <input type="checkbox" checked={chosen.includes(one)} onChange={({ target }) => setChosen(target.checked ? [...chosen, one] : chosen.filter((other) => other !== one))} />
                <span className="min-w-0 break-words">{one}</span>
              </label>
            ))}
          </div>
        )}
      </fieldset>
    </ReasonDialog>
  )
}
