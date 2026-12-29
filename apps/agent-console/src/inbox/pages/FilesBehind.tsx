/** The files behind what somebody decides about: what each is, who gave or made it, and what stands in it. */
import { useState } from 'react'
import { recognisedText } from '../../files/words.ts'
import { withLateTexts } from '../../i18n/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { aboutFile, type Approval } from '../words.ts'
import { FileLink, Shown, WRITTEN } from './GivenFiles.tsx'

/** Loaded when somebody looks at the pages of a file: most decisions are made without. */
const PAGES = { path: 'inbox/pages-of-file', load: async () => (await withLateTexts(import('./PagesOfFile.tsx'), 'paper')).PagesOfFile }

/** What an action would be done with, to be found on the pages of a scan. */
export type DoneWith = Pick<Approval, 'input' | 'inputFields'>

/** A chart or a table that an agent has made is shown at once: what it says is why somebody looks. */
const MADE = { path: 'files/made', load: async () => (await withLateTexts(import('../../files/MadeFile.tsx'), 'made')).MadeLook }

/** The files with which a run began, for whoever decides about an action of it. Without `action`, nobody looks at pages here. */
export function FilesBehind({ area, files, agents, action }: { area: string; files: Approval['files']; /** Their titles, where the page knows them. */ agents?: Approval['names']['agents']; action?: DoneWith }) {
  return (
    files.length > 0 && (
      <ul className="space-y-2">
        {files.map((file) => (
          <li key={file.id}>
            <FileBehind area={area} file={file} {...(agents && { agents })} {...(action && { action })} />
          </li>
        ))}
      </ul>
    )
  )
}

function FileBehind({ area, file, agents, action }: { area: string; file: Approval['files'][number]; agents?: Approval['names']['agents']; action?: DoneWith }) {
  const texts = useTexts()
  const isWritten = file.version !== null
  // what is done with a file that was written is why somebody looks: it is there at once
  const [isOpen, setOpen] = useState(isWritten && action !== undefined && isIn(action.input, file.id))
  const read = recognisedText(texts, file)
  if (file.values === 'other_person')
    return (
      <>
        <bdi className="block break-words">{visible(file.name)}</bdi>
        <p className="text-label break-words text-secondary">{aboutFile(texts, file, agents)}</p>
        <p className="text-label">{texts.t('inbox.data.fileOfOther')}</p>
      </>
    )
  return (
    <>
      <FileLink area={area} file={file} />
      <p className="text-label break-words text-secondary">{aboutFile(texts, file, agents)}</p>
      {file.madeBy !== null && !isWritten && <OpenPage page={MADE} area={area} file={file} />}
      {read && <p className="text-label break-words text-secondary">{read}</p>}
      {(isWritten || (action && file.madeBy === null && file.hasPictures)) && (
        <Shown name={file.name} isOpen={isOpen} setOpen={setOpen}>
          {isWritten ? <OpenPage page={WRITTEN} area={area} file={file} isDecided={action !== undefined} /> : action && <OpenPage page={PAGES} area={area} file={file} action={action} />}
        </Shown>
      )}
    </>
  )
}

/** Its number stands somewhere in the value. */
const isIn = (value: unknown, id: string): boolean => (typeof value === 'string' ? value.includes(id) : typeof value === 'object' && value !== null && Object.values(value).some((one) => isIn(one, id)))
