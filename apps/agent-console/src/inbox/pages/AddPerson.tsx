/** One more person outside is asked, or another address in the place of somebody who was not reached (STP-3). They read the words of the package. */
import { useId, useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { ApiError } from '../../api/client.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { refusedText } from '../words.ts'
import type { AskedOutsideProps, Outside, OutsideRule } from './AskedOutside.tsx'

type Added = Answer<'outside_people.add'>
/** The Runtime has answered that nobody was asked, and why. */
class NotAdded extends ApiError {
  constructor(readonly answer: Added) {
    super(409, 'not_added', '', [], null)
  }
}

export interface AddPersonProps extends Pick<AskedOutsideProps, 'area' | 'about' | 'at' | 'refresh'> {
  rule: OutsideRule
  /** Everybody who was asked until now. */
  others: readonly Outside[]
  instead?: Outside
}

export function AddPerson({ area, about, rule: { groups, languages }, others, at, refresh, instead }: AddPersonProps) {
  const { t, language: own } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const begin = { email: '', name: instead?.name ?? '', language: instead?.language ?? (languages.includes(own) ? own : languages[0]!), group: instead?.group ?? '' }
  const [person, setPerson] = useState(begin)
  const before = useRef(new Set<string>())
  const [missing, setMissing] = useState<'email' | 'group' | null>(null)
  const put = (change: Partial<typeof begin>): void => {
    setPerson((before) => ({ ...before, ...change }))
    if (missing !== null && missing in change) setMissing(null)
  }
  const hasGroups = instead === undefined && groups.length > 0
  const who = visible(instead?.name ?? instead?.address ?? '')
  return (
    <ReasonDialog
      label={t(instead ? 'inbox.outside.replace' : 'inbox.outside.add')}
      {...(instead && { named: t('inbox.outside.replace.of', { who }) })}
      confirmLook="main"
      title={instead ? t('inbox.outside.replace.title', { who }) : t('inbox.outside.add.title')}
      confirm={t('inbox.outside.add.now')}
      reasonLabel={null}
      isForm
      onOpen={() => {
        setPerson(begin)
        before.current = new Set(others.map(({ id }) => id))
        setMissing(null)
      }}
      isReady={() => {
        const lacks = person.email.trim() === '' ? 'email' : hasGroups && person.group === '' ? 'group' : null
        setMissing(lacks)
        if (lacks !== null) document.getElementById(`${id}-${lacks}`)?.focus()
        return lacks === null
      }}
      send={async () => {
        const { email, name, language, group } = person
        const answer = await client('outside_people.add', { params: { area, ...about }, body: { email: email.trim(), name: name.trim() || null, language, group: group || null, insteadOf: instead?.id ?? null } })
        if (answer.outcome !== 'done') throw new NotAdded(answer)
      }}
      // an area can hide addresses, and then a sign stands in the place of what was typed
      hasArrived={() => others.some((one) => !before.current.has(one.id) && one.addedBy !== null && one.insteadOf === (instead?.id ?? null) && (one.address.toLowerCase() === person.email.trim().toLowerCase() || !one.address.includes('@')))}
      failed={(failure) => <Failed failure={failure} />}
      refresh={() => void refresh()}
      at={at}
      said={() => t('inbox.outside.done.added')}
      onDone={() => void refresh()}
      goesAway={instead !== undefined}
    >
      <p className="text-label">{t(about.about === 'approval' ? 'inbox.outside.add.approval' : 'inbox.outside.add.more')}</p>
      <Row id={`${id}-email`} label={t('inbox.outside.add.email')} problem={missing === 'email' ? t('inbox.outside.add.email.missing') : null}>
        {(props) => <input {...props} name="email" type="text" inputMode="email" autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={320} value={person.email} onChange={(event) => put({ email: event.target.value })} className={FIELD} />}
      </Row>
      <Row id={`${id}-name`} label={t('inbox.outside.add.name')}>
        {(props) => <input {...props} name="name" type="text" autoComplete="off" maxLength={200} value={person.name} onChange={(event) => put({ name: event.target.value })} className={FIELD} />}
      </Row>
      {hasGroups && (
        <Row id={`${id}-group`} label={t('inbox.outside.add.group')} problem={missing === 'group' ? t('inbox.outside.add.group.missing') : null}>
          {(props) => (
            <select {...props} name="group" value={person.group} onChange={(event) => put({ group: event.target.value })} className={FIELD}>
              <option value="">{t('inbox.outside.add.group.choose')}</option>
              {groups.map(({ name }) => (
                <option key={name} value={name}>
                  {visible(name)}
                </option>
              ))}
            </select>
          )}
        </Row>
      )}
      {languages.length > 1 && (
        <Row id={`${id}-language`} label={t('inbox.outside.add.language')}>
          {(props) => (
            <select {...props} name="language" value={person.language} onChange={(event) => put({ language: event.target.value as Outside['language'] })} className={FIELD}>
              {languages.map((one) => (
                <option key={one} value={one}>
                  {t(`inbox.outside.language.${one}`)}
                </option>
              ))}
            </select>
          )}
        </Row>
      )}
    </ReasonDialog>
  )
}

interface FieldProps {
  id: string
  'aria-invalid'?: true
  'aria-describedby'?: string
}
function Row({ id, label, problem = null, children }: { id: string; label: string; problem?: string | null; children(props: FieldProps): JSX.Element }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-label font-medium">
        {label}
      </label>
      {children({ id, ...(problem !== null && { 'aria-invalid': true, 'aria-describedby': `${id}-problem` }) })}
      {problem !== null && (
        <p id={`${id}-problem`} className="mt-1 text-label font-medium text-destructive">
          {problem}
        </p>
      )}
    </div>
  )
}

function Failed({ failure: { error, isHeard } }: { failure: Failure }) {
  const texts = useTexts()
  const { t } = texts
  if (error === null) return <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'inbox.outside.add.unsure')}</Notice>
  if (!(error instanceof NotAdded)) return <ErrorWords error={error} />
  const { outcome, why, problem } = error.answer
  return <Notice kind="bad">{outcome === 'refused' ? refusedText(texts, problem) : why !== null ? t(why === 'twice' ? 'inbox.outside.add.twice' : why === 'address' ? 'inbox.outside.add.address' : `outside.why.${why}`) : t(outcome === 'many' ? 'inbox.outside.add.many' : 'inbox.late')}</Notice>
}
