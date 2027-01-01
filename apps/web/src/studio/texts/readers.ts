/** The agents of a project that can read a shared text. Apart from `taking.ts`: no list of texts reads the files of a project. */
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { readFiles } from '../project/read'
import type { Reader } from './taking'

/** The agents of the project by title. One whose file cannot be read is not there: Studio writes nothing into such a file. */
export const readersOf = (files: PackageFiles, name: string): Reader[] =>
  Object.values(readFiles(files).package.model.agents)
    .map(({ id, title, skills, always_read: always, max_tool_calls: calls }): Reader => ({ id, title, reads: always?.includes(name) ? 'always' : skills?.includes(name) ? 'when_needed' : null, callsTools: calls !== 0 }))
    .sort((one, other) => one.title.localeCompare(other.title) || (one.id < other.id ? -1 : 1))
