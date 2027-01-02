/**
 * Whether a path that a chat in the cloud asks for lies in a folder that the person picked (CLI-7), as far as its letters tell. `files.ts` then looks at the disk: links,
 * second names, and what is there now.
 *
 * Nothing here touches the disk, and the system is an argument, so that the rules of Windows and macOS are tested on every machine.
 *
 * It is strict instead of clever. A path is taken as `folders` gave it, letter by letter: with `..` in it, in other letters, as a short name of Windows before the
 * folder, with a stream (`a.txt:b`) or with the name of a device it is refused, also where it would lead to an allowed place.
 */
import { posix, win32 } from 'node:path'
import { COMPUTER_LIMITS } from '@nexgile/platform-client/schemas/computers'

export type PathNo = { no: 'outside'; words: string }

const pathOf = (platform: NodeJS.Platform) => (platform === 'win32' ? win32 : posix)
/** Names that open a device of Windows wherever they stand, also with something after a dot. */
const DEVICE = /^(con|prn|aux|nul|clock\$|conin\$|conout\$|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])\s*(\.|$)/i
// eslint-disable-next-line no-control-regex -- exactly these are looked for
const CONTROL = /[\u0000-\u001f\u007f]/
/** Letters that nobody sees and that turn a name around, so that a person who is asked reads another one. */
const HIDDEN = /[\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/

const no = (words: string): PathNo => ({ no: 'outside', words })

/** macOS keeps a name as it came and finds it in both spellings of an umlaut. */
const spelled = (path: string, platform: NodeJS.Platform) => (platform === 'darwin' ? path.normalize('NFC') : path)

/** `child` is `parent` or lies in it. Both are real, absolute paths of the same system. */
export function isIn(child: string, parent: string, platform: NodeJS.Platform): boolean {
  const { sep } = pathOf(platform)
  const [a, b] = [spelled(child, platform), spelled(parent, platform)]
  return a === b || a.startsWith(b.endsWith(sep) ? b : `${b}${sep}`)
}

/** As `isIn`, for places that must never be reached: large and small letters are the same, whatever the disk thinks. */
export function liesIn(path: string, places: readonly string[], platform: NodeJS.Platform): boolean {
  return places.some((place) => isIn(flat(path, platform), flat(place, platform), platform))
}

/** `path` lies in one of the places, or one of them in it. */
export const touches = (path: string, places: readonly string[], platform: NodeJS.Platform): boolean =>
  liesIn(path, places, platform) || places.some((place) => liesIn(place, [path], platform))

const flat = (path: string, platform: NodeJS.Platform) => path.normalize('NFC').toLowerCase().replaceAll('/', pathOf(platform).sep).replace(/[\\/]+$/, '')

/** The absolute path that is meant, and the picked folder that it lies in. */
export function readAsked(asked: string, folders: readonly string[], platform: NodeJS.Platform, home: string): { path: string; folder: string } | PathNo {
  if (asked.length > COMPUTER_LIMITS.pathChars) return no('The path is too long.')
  if (CONTROL.test(asked)) return no('The path has a control character in it.')
  let path = asked
  if (platform === 'win32') {
    path = path.replaceAll('/', '\\')
    if (/^\\\\[?.](\\|$)/.test(path) || path.startsWith('\\??\\')) return no('Paths of devices are not used here.')
  }
  const { sep, isAbsolute, join, normalize } = pathOf(platform)
  if (path === '~' || path.startsWith(`~${sep}`)) path = join(home, '.') + path.slice(1)
  const parts = path.split(sep)
  if (parts.includes('..')) return no('A path with ".." in it is not used here. Write the whole path.')
  if (platform === 'win32') {
    const drive = /^[A-Za-z]:/.test(path)
    if (drive && path[2] !== '\\') return no('Write the whole path, with the letter of the drive and a backslash after it.')
    for (const part of drive ? parts.slice(1) : parts) {
      if (part.includes(':')) return no('A colon in a name opens another stream of the file, which is not used here.')
      if (/[. ]$/.test(part) && part !== '.') return no('Windows leaves out a dot or a space at the end of a name, so this is another name of the same place.')
      if (DEVICE.test(part)) return no('This is the name of a device of Windows.')
      if (/[<>"|?*]/.test(part)) return no('Windows has no such name.')
    }
  }
  if (!isAbsolute(path)) {
    if (folders.length !== 1) return no('Write the whole path, as the list of folders gives it.')
    path = join(folders[0]!, path)
  }
  // without this: `/x/shared/.` and a slash at the end
  path = normalize(path)
  if (path.length > 1 && path.endsWith(sep) && !/^[A-Za-z]:\\$/.test(path)) path = path.slice(0, -1)
  // The innermost one, when one picked folder lies in another
  const folder = folders.filter((one) => isIn(path, one, platform)).sort((a, b) => b.length - a.length)[0]
  if (!folder) {
    const other = folders.find((one) => liesIn(path, [one], platform))
    return no(other ? `Write the folder as it is called: ${other}` : 'It is not in a folder that the person picked.')
  }
  // on macOS the folder is written as it was picked, and the rest as it was asked
  return { path: platform === 'darwin' ? folder + spelled(path, platform).slice(spelled(folder, platform).length) : path, folder }
}

/** Where browsers and mail programs keep the sign-ins, cookies and letters of their person, in the home folder. */
const PROGRAMS: Partial<Record<NodeJS.Platform, readonly string[]>> = {
  linux: [
    '.mozilla', '.config/mozilla', '.librewolf', '.config/google-chrome', '.config/chromium', '.config/microsoft-edge', '.config/BraveSoftware', '.config/opera', '.config/vivaldi',
    '.thunderbird', '.config/evolution', 'snap/firefox', 'snap/chromium', 'snap/thunderbird', '.var/app',
  ],
  darwin: [
    'Library/Application Support/Google/Chrome', 'Library/Application Support/Chromium', 'Library/Application Support/Microsoft Edge', 'Library/Application Support/BraveSoftware',
    'Library/Application Support/Firefox', 'Library/Application Support/com.operasoftware.Opera', 'Library/Application Support/Vivaldi', 'Library/Application Support/Arc',
    'Library/Safari', 'Library/Containers', 'Library/Group Containers', 'Library/Mail', 'Library/Messages', 'Library/Thunderbird',
  ],
  win32: [
    'AppData/Local/Google/Chrome', 'AppData/Local/Chromium', 'AppData/Local/Microsoft/Edge', 'AppData/Local/BraveSoftware', 'AppData/Local/Vivaldi', 'AppData/Roaming/Mozilla',
    'AppData/Roaming/Opera Software', 'AppData/Roaming/Thunderbird', 'AppData/Local/Packages', 'AppData/Local/Microsoft/Outlook', 'AppData/Local/Microsoft/Credentials',
    'AppData/Roaming/Microsoft/Credentials', 'AppData/Roaming/Microsoft/Protect',
  ],
}
export const programPlaces = (home: string, platform: NodeJS.Platform): string[] => (PROGRAMS[platform] ?? []).map((one) => pathOf(platform).join(home, one))

export type FolderNo = 'not_absolute' | 'whole_disk' | 'home' | 'private' | 'control'

/** Whether a folder may be picked at all. `real`: without the links on the way. */
export function mayPick(real: string, { platform, home, places }: { platform: NodeJS.Platform; home: string; /** Keys and settings: `sensitivePaths` */ places: readonly string[] }): FolderNo | null {
  const { isAbsolute, parse, dirname } = pathOf(platform)
  if (CONTROL.test(real) || HIDDEN.test(real)) return 'control'
  if (!isAbsolute(real) || (platform === 'win32' && !/^([A-Za-z]:\\|\\\\)/.test(real))) return 'not_absolute'
  const flat = (path: string) => path.replace(/[\\/]+$/, '').toLowerCase()
  if (flat(real) === flat(parse(real).root)) return 'whole_disk'
  // the home folder, and everything above it: `/home`, `C:\Users`
  for (let at = home; ; at = dirname(at)) {
    if (flat(at) === flat(real)) return at === home ? 'home' : 'whole_disk'
    if (dirname(at) === at) break
  }
  return touches(real, places, platform) ? 'private' : null
}

/** For the question at the computer: letters that would turn the line around are shown as what they are. */
export const plainly = (text: string): string => text.replace(new RegExp(`${HIDDEN.source}|[\\u0000-\\u0008\\u000b-\\u001f\\u007f]`, 'g'), (one) => `\\u${one.charCodeAt(0).toString(16).padStart(4, '0')}`)
