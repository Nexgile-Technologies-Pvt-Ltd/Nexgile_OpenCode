/** With which secret of the area the calls of a program are signed, and the way to a new one: it is made here, because the program needs it before the first call. */
import { type ReactNode, useRef, useState } from 'react'
import { newSecret } from '../../alerts/shared.ts'
import type { Changing } from '../../alerts/pages/AlertList.tsx'
import type { AreaOfMe } from '../../pages/index.ts'
import { Refused } from '../../settings/pages/Refused.tsx'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Field } from '../../ui/PageField.tsx'
import { visible } from '../../ui/outside.ts'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { ShownOnce } from '../../ui/ShownOnce.tsx'

const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/

export interface PlannedSecretProps {
  area: AreaOfMe
  changing: Changing
  chosen: string
  error: ReactNode
  choose(name: string): void
}

export function PlannedSecret({ area, changing, chosen, error, choose }: PlannedSecretProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  // the secrets of an area are among its connections. Without that part, the settings file alone has them
  const hasPages = area.features?.includes('connections') ?? false
  const known = useAnswer('secrets.choices', { params: { area: area.id } }, { waits: !hasPages })
  const secrets = known.data?.secrets ?? []
  const [name, setName] = useState('')
  const [isWrong, setWrong] = useState(false)
  /** What was sent last. The page has made up the value, so it can show it also when only the answer got lost. */
  const sent = useRef({ name: '', value: '', waits: false })
  const [made, setMade] = useState<{ name: string; value: string; waits: boolean } | null>(null)
  if (!hasPages) {
    return (
      <Field field="secret" label={t('usage.plan.secret')} hint={t('usage.plan.secret.file')} error={error}>
        {(shared) => <input {...shared} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={64} value={chosen} onChange={(event) => choose(event.target.value)} />}
      </Field>
    )
  }
  const names = new Set([...secrets.map((one) => one.name), ...(made ? [made.name] : [])])
  const proposed = (): string => {
    for (let count = 1; ; count++) {
      const one = count === 1 ? 'reports' : `reports-${count}`
      if (!names.has(one)) return one
    }
  }
  return (
    <div className="space-y-3">
      <Field field="secret" label={t('usage.plan.secret')} hint={t('usage.plan.secret.hint')} error={error}>
        {(shared) => (
          <select {...shared} value={chosen} onChange={(event) => choose(event.target.value)}>
            <option value="">{t('usage.plan.secret.choose')}</option>
            {[...new Set([...names, ...(chosen === '' ? [] : [chosen])])].toSorted().map((one) => {
              const secret = secrets.find((each) => each.name === one)
              return (
                <option key={one} value={one}>
                  {visible(secret?.title ?? one)}
                </option>
              )
            })}
          </select>
        )}
      </Field>
      {made && (
        <ShownOnce
          key={made.value}
          title={t('usage.plan.secret.made', { name: made.name })}
          once={t(made.waits ? 'usage.plan.secret.waits' : 'usage.plan.secret.once')}
          value={made.value}
          copy={t('alerts.form.secret.copy')}
          kept={t('usage.plan.secret.kept')}
          close={() => setMade(null)}
        />
      )}
      <ReasonDialog
        label={t('usage.plan.secret.new')}
        title={t('usage.plan.secret.new.title')}
        confirm={t('usage.plan.secret.new.now')}
        confirmLook="main"
        reasonLabel={t('changes.reason')}
        isForm
        onOpen={() => {
          setName(proposed())
          setWrong(false)
          sent.current = { name: '', value: newSecret(), waits: false }
        }}
        isReady={() => {
          const isName = NAME.test(name.trim())
          setWrong(!isName)
          return isName
        }}
        send={async (reason) => {
          sent.current.name = name.trim()
          const { proposal } = await client('secrets.make', { params: { area: area.id }, body: { name: sent.current.name, value: sent.current.value, reason } })
          sent.current.waits = proposal !== null
        }}
        failed={(failure) => <Refused failure={failure} />}
        refresh={changing.refresh}
        at={changing.at}
        hasArrived={({ reason }) => {
          // the name of a setting, and written so that it does not look like the beginning of a text (`scripts/size-budget.ts`)
          const setting = ['secrets', sent.current.name].join('.')
          const isMine = (one: { by: { id: string }; reason: string } | null | undefined): boolean => one?.by.id === changing.me && one.reason === reason
          sent.current.waits = changing.proposals.some((one) => one.name === setting && isMine(one))
          return sent.current.waits || changing.settings.some((one) => one.name === setting && isMine(one.change))
        }}
        said={() => t('usage.plan.secret.said')}
        onDone={() => {
          setMade({ ...sent.current })
          choose(sent.current.name)
          void known.refresh()
        }}
      >
        <p className="text-label">{t('usage.plan.secret.new.what')}</p>
        <Field field="name" label={t('usage.plan.secret.name')} hint={t('usage.plan.secret.name.hint')} error={isWrong ? t('usage.plan.secret.name.wrong') : null}>
          {(shared) => <input {...shared} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={63} value={name} onChange={(event) => setName(event.target.value)} />}
        </Field>
      </ReasonDialog>
    </div>
  )
}
