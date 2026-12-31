/** The form of a connection, a new one or one that a page has saved. Which form it is, the kind says, and of a database or a document system its system. */
import type { ReactNode } from 'react'
import { ConnectionForm } from '../../http-services/pages/ConnectionForm.tsx'
import type { EditProps } from '../../http-services/pages/use-edit.tsx'
import { OpenPage } from '../../shell/OpenPage.tsx'

/** Most connections need none of them. */
const DATABASE = { path: 'connections/form/sql', load: async () => (await import('../../databases/pages/DatabaseForm.tsx')).DatabaseForm }
const DOCUMENTS = { path: 'connections/form/documents', load: async () => (await import('./DocumentSystemForm.tsx')).DocumentSystemForm }
const APP = { path: 'connections/form/app', load: async () => (await import('./AppForm.tsx')).AppForm }
const GIT = { path: 'connections/form/git', load: async () => (await import('./GitForm.tsx')).GitForm }
const WEB = { path: 'connections/form/web', load: async () => (await import('./WebForm.tsx')).WebForm }

interface FormOfProps extends EditProps {
  /** Of a ready system: which one of the catalogue. */
  app: string | null
  /** The name of a new one, until somebody types another. */
  proposed?: string
  /** The Runtime has asked a database that is saved, so there is more to hear about it. */
  heard?(): Promise<void>
  /** Below the secret, such as until when its certificate holds. */
  children?: ReactNode
}

export function FormOf({ app, proposed, heard, ...props }: FormOfProps) {
  const { form } = props
  // another system is another database: the form and what somebody typed into it begin anew
  if (form.system && form.kind === 'document_system') return <OpenPage key={form.system.id} page={DOCUMENTS} {...props} form={{ ...form, system: form.system }} />
  if (form.system) return <OpenPage key={form.system.id} page={DATABASE} {...props} form={{ ...form, system: form.system }} {...(heard && { heard })} />
  // the page of its knowledge base has that one
  if (form.kind === 'index' || form.kind === 'graph') return null
  if (form.kind === 'git') return <OpenPage page={GIT} {...props} {...(proposed !== undefined && { proposed })} />
  if (form.kind === 'web') return <OpenPage page={WEB} {...props} {...(proposed !== undefined && { proposed })} />
  return app !== null ? <OpenPage page={APP} {...props} app={app} {...(proposed !== undefined && { proposed })} /> : <ConnectionForm {...props} kind={form.kind} {...(proposed !== undefined && { proposed })} />
}
