/** Forms of the app that take a number, for typed-numbers.browser.test.ts. What they save stands in `window.saved`. */
import * as React from 'react'
import { createRoot } from 'react-dom/client'
import i18next from 'i18next'
import { initReactI18next } from 'react-i18next'
import en from '../../../../../shared/src/i18n/locales/en.json'
import { HookFormDialog } from '@/components/hooks-panel/HookFormDialog'
import { ProfileModelSettingsDialog } from '@/components/settings/ProfileModelSettingsDialog'
import { LabelValuePopover } from '@/components/ui/label-value-popover'
import { ModalProvider } from '@/context/ModalContext'
import { ThemeProvider } from '@/context/ThemeContext'

const saved: Record<string, unknown> = {}
Object.assign(window, { saved, electronAPI: { saveHook: async (_: string, { hook }: { hook: unknown }) => { saved.hook = hook; return hook } } })

const PROFILE = { slug: 'own', name: 'Own', modelSettings: { customModelInfo: { inputPrice: 1.125 } } }

function Page() {
  const [open, setOpen] = React.useState<string | null>(null)
  const [value, setValue] = React.useState<string | undefined>('3')
  return (
    <>
      {['hook', 'profile'].map((name) => <button key={name} type="button" id={`open-${name}`} onClick={() => setOpen(name)}>{name}</button>)}
      <output id="label">{value ?? 'none'}</output>
      <LabelValuePopover label={{ id: 'size', name: 'Size', valueType: 'number' } as never} value={value} onValueChange={setValue} open={open === 'label'} onOpenChange={(is) => setOpen(is ? 'label' : null)}>
        <button type="button" id="open-label">Size</button>
      </LabelValuePopover>
      <HookFormDialog open={open === 'hook'} onOpenChange={() => setOpen(null)} workspaceId="one" />
      <ProfileModelSettingsDialog profile={open === 'profile' ? PROFILE as never : null} onOpenChange={() => setOpen(null)} onSave={async (settings) => { saved.profile = settings; return null }} onRefreshModels={async () => ({ success: true })} />
    </>
  )
}
await i18next.use(initReactI18next).init({ lng: 'en', resources: { en: { translation: en } }, keySeparator: false, nsSeparator: false, interpolation: { escapeValue: false } })
createRoot(document.getElementById('root')!).render(<ThemeProvider><ModalProvider><Page /></ModalProvider></ThemeProvider>)
