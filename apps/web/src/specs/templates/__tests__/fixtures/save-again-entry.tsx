/**
 * Browser fixture of ../save-again.browser.test.ts: a template whose first save is stored, but the answer gets lost. The readings after that
 * wait until the test lets them go (`window.readings`), in any order. `?theirs`: somebody else stored another text instead.
 */
import { createRoot } from 'react-dom/client'
import { initReactI18next, useTranslation } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import { useTemplate } from '../../use-template'

setupI18n([initReactI18next])

const BEFORE = { type: 'feature', group: 'feature', customised: false, markdown: 'Before.\n', builtIn: 'Before.\n', updatedAt: null, updatedBy: null }
const isTheirs = new URLSearchParams(location.search).has('theirs')
let stored: Record<string, unknown> = BEFORE
let puts = 0
const readings: (() => void)[] = []
Object.assign(window, { readings })

const client = {
  async call(name: string, { body }: { body?: { markdown: string } } = {}) {
    if (name === 'specs.templates.list') return { items: [] }
    if (name === 'specs.templates.put') {
      if (++puts === 1) {
        stored = { ...BEFORE, customised: true, markdown: isTheirs ? 'Theirs.\n' : body!.markdown, updatedAt: '2027-01-01T00:00:01.000Z', updatedBy: 'u1' }
        throw new TypeError('Failed to fetch')
      }
      throw Object.assign(new Error('changed'), { code: 'conflict', details: { reason: 'settings_changed', current: { updatedAt: stored.updatedAt } } })
    }
    const answer = stored
    if (puts > 1) await new Promise<void>((go) => readings.push(go))
    return answer
  },
}

function Page() {
  const { t } = useTranslation()
  const open = useTemplate({ org: { orgId: 'o1', role: 'owner' } as never, project: { id: 'p1', allowed: ['project.manage'] } as never, client: client as never, scope: 'project', selected: 'feature', onNotAllowed: () => undefined })
  return (
    <>
      <textarea aria-label="Template" value={open.text} onChange={(event) => open.edit(event.target.value)} />
      <button type="button" data-save="" disabled={open.busy !== null} onClick={() => void open.save()}>Save</button>
      <button type="button" data-read="" onClick={() => void open.loadDetail(true)}>Read again</button>
      <output data-said="">{open.problem ? t(open.problem.key as 'specs.problem.unknown', open.problem.values) : open.saved ?? ''}</output>
      <output data-dirty="">{String(open.dirty)}</output>
    </>
  )
}

createRoot(document.getElementById('root')!).render(<Page />)
