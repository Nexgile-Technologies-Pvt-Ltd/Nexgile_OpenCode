/** What an address does, for whoever does not change it: how its events are proven, which are taken, and which value of the run comes out of which place. */
import type { ReactNode } from 'react'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { saidWords } from '../../choices/later.ts'
import { fieldOf } from '../../starts/input.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import type { AddressValue, OneAddress } from '../form.ts'
import { formKey, ofWorkflow } from '../words.ts'
import { TheAddress } from './AddressForm.tsx'
import { SecretPart } from './SecretPart.tsx'

export function AddressFacts({ area, one, isAdministrator, at, refresh }: { area: AreaOfMe; one: OneAddress; isAdministrator: boolean; at: number | null; refresh(): void }) {
  const { t } = useTexts()
  const { address } = one
  const value = one.value as unknown as AddressValue | null
  const input = one.input as unknown as ObjectData | null
  const titleOf = (name: string): string => visible(input && Object.hasOwn(input.properties, name) ? fieldOf(name, input.properties[name]!, false).title : name)
  const chosen = saidWords({ t }, value?.connections)
  const facts: ReadonlyArray<readonly [string, ReactNode]> = [
    [t('schedules.facts.does'), ofWorkflow(address)],
    [t('addresses.form.sign'), t(formKey(address.form))],
    [t('addresses.form.take'), value?.take ? value.take.map(visible).join(', ') : t('addresses.form.take.all')],
    ...(chosen === null ? [] : [[t('chosen.later.facts'), chosen] as const]),
  ]
  const fields = Object.entries(value?.input ?? {})
  return (
    <div className="space-y-4">
      <TheAddress address={address.address} />
      <dl className="grid gap-x-4 gap-y-2 text-label sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
        {facts.map(([name, text]) => (
          <div key={name} className="contents">
            <dt className="text-secondary">{name}</dt>
            <dd className="wrap-anywhere max-sm:mb-1">{text}</dd>
          </div>
        ))}
      </dl>
      <SecretPart area={area} address={address} mayChange={false} at={at} refresh={refresh} />
      {fields.length > 0 && (
        <div className="rounded-lg border text-label">
          <dl className="divide-y divide-subtle">
            {fields.map(([name, from]) => (
              <div key={name} className="grid gap-x-4 px-3 py-2 sm:grid-cols-2">
                <dt>{titleOf(name)}</dt>
                <dd className="wrap-anywhere">
                  <code className="font-mono text-mono-ui">{visible('from' in from ? from.from : JSON.stringify(from.value))}</code>
                  {'from' in from && from.or !== undefined && ` ${t('addresses.facts.or', { value: from.or === '' ? '“”' : visible(typeof from.or === 'string' ? from.or : JSON.stringify(from.or)) })}`}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      {!value?.input && <p className="text-label">{t('addresses.map.whole')}</p>}
      <p className="text-label text-secondary">{t(isAdministrator ? 'schedules.facts.locked' : 'addresses.facts.who')}</p>
    </div>
  )
}
