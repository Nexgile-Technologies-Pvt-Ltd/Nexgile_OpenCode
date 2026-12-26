/** Every project's agent workspace has the same name (#1274): the dialogs about one say whose it is. */
import { expect, test } from 'bun:test'
import { render, textOf } from '../../../specs/__tests__/fixtures'
import type { SettingsDialogProps } from '../../../settings/components/SettingsDialog'
import { DeleteWorkspaceDialog } from '../DeleteWorkspaceDialog'
import { WorkspaceSettingsDialog } from '../WorkspaceSettingsDialog'
import { workspace } from './fixtures'

const nothing = () => {}
const Frame = ({ title, description, children }: SettingsDialogProps) => <form><h2>{title}</h2>{description}{children}</form>
const of = (key: string, name: string) => workspace({ name: 'Project agent', kind: 'specs_agent', myAccess: 'manage', project: { id: '0190a0a0-0000-7000-8000-00000000000a', key, name } })
const dialogs = (ws: ReturnType<typeof workspace>) => [
  textOf(render(<DeleteWorkspaceDialog workspace={ws} orgId="o" onDeleted={nothing} onClose={nothing} Frame={Frame} />)),
  textOf(render(<WorkspaceSettingsDialog workspace={ws} orgId="o" orgSlug="coral" onSaved={nothing} onGone={nothing} onClose={nothing} Frame={Frame} />)),
]

test('Delete and Settings name the project, with its key because two projects may share a name', () => {
  const [mobile, archive] = [dialogs(of('TEL', 'Network core')), dialogs(of('OLD', 'Network core'))]
  for (const text of mobile) expect(text).toContain('TEL, Network core')
  for (const text of archive) expect(text).toContain('OLD, Network core')
})

test('a workspace that people open is named as before', () => {
  const [gone, settings] = dialogs(workspace({ name: 'Night bench' }))
  expect(gone).not.toContain('The agent of the project')
  expect(settings).toContain('Settings of Night bench')
})
