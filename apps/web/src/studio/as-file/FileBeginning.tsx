/** A new project that begins with a file (FLW-8): the choice of the file and what is in it. Loaded when somebody asks for it. */
import { useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioFileInput } from '@nexgile/platform-client'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useKnownSession } from '../../shell/session'
import type { ProjectView } from '../paths'
import { canKeepTables, keepTables } from './keep-tables'
import { textsOf, titled } from './taking'
import { TakeInFile } from './TakeInFile'
import { useTakeIn } from './use-take-in'

export interface FileToBeginWith {
  /** Of the file. */
  name: string
  /** What the project in it is called. */
  title: string | null
  /** Why nothing can begin with it in this browser. Asked before a project is made. */
  refused?(): Promise<string | null>
  /** The files of version 1, for a project that is called so. */
  files(title: string): StudioFileInput[]
  /** What is left to do when the project is there, and the page to go to. */
  made(projectId: string): Promise<ProjectView | undefined>
}

export function FileBeginning({ disabled, onReady }: { disabled: boolean; /** Null: nothing that a project can begin with, or not yet while `isReading`. */ onReady(ready: FileToBeginWith | null, isReading: boolean): void }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const userId = useKnownSession().session?.user.id ?? ''
  const taking = useTakeIn(null)
  const { found, after, judged, isStopped } = taking
  const isReading = found.is === 'being_read' || (after !== null && judged === null && !isStopped)
  const ready = useMemo((): FileToBeginWith | null => {
    if (found.is === 'tables' && found.found.ok && found.found.tables.length > 0) {
      const { name, found: { tables } } = found
      return {
        name, title: tables[0]!.title, files: () => [],
        refused: async () => ((await canKeepTables({ userId, orgId, projectId: '' })) ? null : t('studio.asFile.failed.notKept')),
        async made(projectId) {
          await keepTables({ userId, orgId, projectId }, tables, { name, files: new Map(), version: 1 })
          return 'tables'
        },
      }
    }
    if (!after || !judged || (found.is !== 'package' && found.is !== 'flows')) return null
    // The head that a drawing gets is ours, so it is called as the person calls the project. A package comes in as it is
    return { name: found.name, title: judged.title, files: (title) => textsOf(found.is === 'flows' ? titled(after, title) : after), made: async () => undefined }
  }, [found, after, judged, userId, orgId, t])
  const tell = useRef(onReady)
  tell.current = onReady
  useEffect(() => tell.current(ready, isReading), [ready, isReading])
  return <TakeInFile of={taking} disabled={disabled} />
}
