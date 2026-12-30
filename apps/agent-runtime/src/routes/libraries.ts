/** The small libraries for programs that start runs (docs/agents/program-libraries.md): which version goes with this Runtime, and the one line that installs it. */
import { INSTALL_LINES, librariesFor, LIBRARY_REGISTRIES, PROGRAM_LIBRARIES } from '@nexgile/agent-spec/program-libraries'
import { z } from 'zod'
import { route } from '../http/routes.ts'

export const libraryRoutes = [
  route({
    id: 'libraries.get',
    method: 'GET',
    path: '/api/v1/areas/:area/libraries',
    who: { kind: 'any_role' },
    summary: 'The libraries for programs that start runs: which version goes with this Runtime, and the one line that installs it in each language.',
    answer: z.object({
      /** `1.8`. Null: a build that no release has made. */
      runtime: z.string().nullable(),
      /** The version to install. Null: none that goes with this Runtime is at the public registries. */
      version: z.string().nullable(),
      /** False: none is at the public registries yet, and they come as files. */
      isAtRegistries: z.boolean(),
      libraries: z.array(z.object({ language: z.enum(PROGRAM_LIBRARIES), registry: z.string(), /** Null: where `version` is. */ line: z.string().nullable() })),
      /** Which library goes with which Runtime, the newest first. */
      versions: z.array(z.object({
        /** `1.8`, or the whole version of one that is marked as wrong. */
        library: z.string(),
        /** The oldest and the newest Runtime that it goes with. Null: it is marked as wrong. */
        runtimes: z.object({ from: z.string(), to: z.string() }).nullable(),
        state: z.enum(['newest', 'supported', 'wrong']),
        /** Why nobody should take it. */
        why: z.string().nullable(),
      })),
    }),
    example: {
      answer: {
        runtime: '1.8', version: '1.8.0', isAtRegistries: true,
        libraries: PROGRAM_LIBRARIES.map((language) => ({ language, registry: LIBRARY_REGISTRIES[language], line: INSTALL_LINES[language]('1.8.0') })),
        versions: [
          { library: '1.8', runtimes: { from: '1.7', to: '1.9' }, state: 'newest', why: null },
          { library: '1.6.1', runtimes: null, state: 'wrong', why: 'It loses the key when it tries again.' },
        ],
      },
    },
    async handle({ runtime: { release } }) {
      const { version, releases } = release()
      const { lines, ...found } = librariesFor(version, releases)
      return {
        ...found,
        libraries: PROGRAM_LIBRARIES.map((language) => ({ language, registry: LIBRARY_REGISTRIES[language], line: found.version === null ? null : INSTALL_LINES[language](found.version) })),
        versions: lines.map(({ library, runtimes, state, why = null }) => ({ library, runtimes: runtimes && { from: runtimes[0], to: runtimes[1] }, state, why })),
      }
    },
  }),
]
