import type { Command } from '../command.ts'
import { CommandError, EXIT, wrongUse } from '../exit.ts'
import { accessNote, accountNote, baseNote, findRelease, keyNote, nameOf, reserveNote, type MissingAccess, type MissingAccount, type MissingBase, type Release } from '../releases.ts'
import { connect, REASON, RUNTIME_EXITS, RUNTIME_OPTIONS } from '../runtime.ts'
import { count, time } from '../text.ts'

export const activate: Command = {
  name: 'activate',
  summary: 'Let the new runs of a package take an installed release, a new one or an older one',
  words: '<release>',
  options: { reason: REASON, ...RUNTIME_OPTIONS },
  more: 'A release is named by its package and version, such as refund@1.2.0, or by its id. Open runs stay with the release that they began with.\nTo step back, activate the older release. In a terminal, it shows what changes and asks before. When somebody else activates another\nrelease in the same moment, nothing changes, and it says so.',
  examples: [
    { line: 'nexgile-agents activate refund@1.2.0 --reason "Lower limit"', says: 'New runs of "refund" take this version from now on.' },
    { line: 'nexgile-agents activate refund@1.1.0 --reason "1.2.0 asks too often" --yes', says: 'Steps back, without a question.' },
  ],
  exits: { 0: 'The release is active, now or before.', 1: 'There is no such release, or the Runtime refuses it: the message says why. Or you did not say yes.', 2: 'Wrong use, no reason, or no address or access key.', ...RUNTIME_EXITS },
  async run(call, around) {
    const [word] = call.words
    const { reason } = call.options
    if (word === undefined) throw wrongUse('Say which release: nexgile-agents activate <package>@<version> --reason <text>.')
    if (reason === undefined) throw wrongUse('Say why: --reason <text>. It stays in the record of the area.')
    const runtime = await connect(call, around)
    const { release, active } = await findRelease(runtime, word)
    const { id: area, name } = runtime.area
    const is = `${release.package} ${release.version}`
    if (release.id === active?.id) return { exit: EXIT.ok, json: { area, release, before: release, missingReserves: [] }, notes: [`${is} is the active one in ${name} already.`] }

    const stay = active && active.openRuns > 0 ? ` ${count(active.openRuns, 'open run')} of ${active.version} ${active.openRuns === 1 ? 'stays' : 'stay'} with it.` : ''
    if (around.ask) {
      const before = [
        `${name} at ${runtime.address}`,
        active ? `Active now: ${active.package} ${active.version}.${stay}` : `No release of ${release.package} is active now.`,
        `New runs would take ${is}, signed with ${release.signer}, installed at ${time(release.installedAt)}.`,
        ...(release.state === 'installed' ? [] : [`It is ${release.state}${release.stateReason ? `: ${release.stateReason}` : ''}.`]),
      ]
      const answer = await around.ask(`Activate ${is}? Type yes: `, before)
      if (answer.trim().toLowerCase() !== 'yes') throw new CommandError(EXIT.problem, 'not_wanted', 'Nothing was changed.')
    }
    const done = await runtime.call<{ release: Release; before: Release | null; missingReserves: string[]; /** These are not there in a Runtime of an older version. */ warnings?: Array<{ code: string; message: string }>; missingKeys?: string[]; missingAccess?: MissingAccess[]; missingAccounts?: MissingAccount[]; missingBases?: MissingBase[] }>('/api/v1/areas/:area/releases/:release/activate', { method: 'POST', params: { release: release.id }, body: { reason, instead: active?.id ?? null } })
    return {
      exit: EXIT.ok,
      json: { area, ...done },
      notes: [
        `${is} is active in ${name}.${stay}`,
        ...(done.warnings ?? []).map(({ message }) => `Its tests: ${message}`),
        ...reserveNote(done.missingReserves, name),
        ...keyNote(done.missingKeys, name),
        ...accessNote(done.missingAccess, name),
        ...accountNote(done.missingAccounts, name),
        ...baseNote(done.missingBases, done.release.package, name),
        ...(done.before ? [`To step back: nexgile-agents activate ${nameOf(done.before)} --reason <why>`] : []),
      ],
    }
  },
}
