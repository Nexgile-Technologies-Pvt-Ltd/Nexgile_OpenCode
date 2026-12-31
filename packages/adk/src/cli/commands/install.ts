import type { Command, Result } from '../command.ts'
import { CommandError, EXIT, wrongUse } from '../exit.ts'
import { MOST_RELEASE_BYTES, readNamed } from '../named-file.ts'
import { accessNote, accountNote, baseNote, closedBases, keyNote, listed, nameOf, reserveNote, type MissingAccess, type MissingAccount, type MissingBase, type Release } from '../releases.ts'
import { connect, RUNTIME_EXITS, RUNTIME_OPTIONS } from '../runtime.ts'

interface Installed {
  release: Release
  missingConnections: string[]
  missingModels: string[]
  missingReserves: string[]
  /** Not there in a Runtime of an older version. */
  missingAccess?: MissingAccess[]
  /** Only there when the release uses a part that is switched off in the area. */
  missingLabels?: Array<{ role: string; agent: string; labels: string[] }>
  missingFeatures?: string[]
  /** Only there when the area lacks a key with which its steps encrypt or sign. */
  missingKeys?: string[]
  /** Only there when an account at a business system is missing, or may not do enough. */
  missingAccounts?: MissingAccount[]
  /** Only there when a knowledge base of the area is missing, closed or not approved. */
  missingBases?: MissingBase[]
}

/** A package that is signed and cannot run there: every place in it, and not only the first. */
function mistakes(err: unknown): Result {
  const { code, message, more } = err as CommandError
  const fields = (more.fields as Array<{ field: string; message: string }> | undefined) ?? []
  return { exit: EXIT.problem, json: { error: { ...more, code, message } }, notes: [message, ...fields.map((one) => `${one.field} ${one.message}`)] }
}

export const install: Command = {
  name: 'install',
  summary: 'Bring a signed release into an area of a Runtime. It does not become active',
  words: '<file>',
  options: RUNTIME_OPTIONS,
  more: 'It prints the id of the release. The Runtime checks the signature, every file and the package itself. New runs take the release after\n"nexgile-agents activate". The same file can be sent again, for example after a broken connection.',
  examples: [
    { line: 'nexgile-agents install refund-1.2.0.release.tar.gz', says: 'Installs what "nexgile-agents sign" wrote.' },
    { line: 'nexgile-agents activate "$(nexgile-agents install refund-1.2.0.release.tar.gz)" --reason "Lower limit"', says: 'Installs and activates it in one line, for a build server.' },
  ],
  exits: { 0: 'The release is installed, now or before.', 1: 'The Runtime refuses it. The reason is on the error output, or in "error.reason" with --json.', 2: 'Wrong use, a file that does not exist, or no address or access key.', ...RUNTIME_EXITS },
  async run(call, around) {
    if (call.words[0] === undefined) throw wrongUse('Say which release: nexgile-agents install <file>.')
    const { bytes } = readNamed(call.words[0], around, 'a release', MOST_RELEASE_BYTES)
    const runtime = await connect(call, around)
    let installed: Installed
    try {
      installed = await runtime.call<Installed>('/api/v1/areas/:area/releases', { method: 'POST', body: bytes })
    } catch (err) {
      if (err instanceof CommandError && err.more.reason === 'package_invalid') return mistakes(err)
      throw err
    }
    const { release, missingConnections, missingModels, missingReserves, missingAccess, missingAccounts, missingLabels = [], missingBases, missingFeatures = [], missingKeys } = installed
    const { name } = runtime.area
    const is = `${release.package} ${release.version} is installed in ${name}`
    const lacks = [
      ...(missingConnections.length > 0 ? [`Before it can be activated, ${name} needs ${listed(missingConnections, 'connection')}.`] : []),
      ...(missingModels.length > 0 ? [`Before it can be activated, the settings of the Runtime have to name a model for ${listed(missingModels, 'role')} in ${name}.`] : []),
      ...missingLabels.map(({ role, agent, labels }) => `Before it can be activated, the role "${role}" in ${name} needs a model of a connection with ${listed(labels, 'label')}: the agent "${agent}" asks for ${labels.length === 1 ? 'it' : 'them'}.`),
      ...closedBases(missingBases, release.package, name),
      ...(missingFeatures.length > 0 ? [`Before it can be activated, the settings of the Runtime have to switch on ${listed(missingFeatures, 'part')} in ${name}: "features: [${missingFeatures.join(', ')}]".`] : []),
    ]
    return {
      exit: EXIT.ok,
      json: { area: runtime.area.id, ...installed },
      lines: [release.id],
      notes: [
        release.isActive ? `${is}, and it is the active one.` : `${is}. New runs do not take it yet.`,
        ...lacks,
        ...reserveNote(missingReserves, name),
        ...keyNote(missingKeys, name),
        ...(release.isActive || lacks.length > 0 ? [] : [`So that they do: nexgile-agents activate ${nameOf(release)} --reason <why>`]),
        ...accessNote(missingAccess, name),
        ...accountNote(missingAccounts, name),
        ...baseNote(missingBases, release.package, name),
      ],
    }
  },
}
