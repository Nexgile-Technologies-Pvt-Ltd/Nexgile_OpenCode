/**
 * Whether opening a file with the computer's default program starts a program instead of showing something.
 *
 * A folder that somebody cloned or unpacked holds what its author put there. `guide.command` or `report.js` in it looks
 * like every other file in a list or a link, and the system runs it when it is "opened" (`shell.openPath`, a double click).
 * Git leaves no mark of where a file came from, so neither Gatekeeper nor SmartScreen asks. The app asks (open-outside.ts).
 */
import { closeSync, openSync, readSync, statSync } from 'node:fs'
import { basename, extname } from 'node:path'

const list = (names: string): ReadonlySet<string> => new Set(names.split(' '))

/** On every system: packages, and what Java runs. */
const EVERYWHERE = list('jar jnlp')
const BY_SYSTEM: Partial<Record<NodeJS.Platform, ReadonlySet<string>>> = {
  // What Windows runs by itself (PATHEXT), what its own helpers run, and what only leads to one of them
  win32: list('com exe bat cmd vbs vbe js jse wsf wsh ws wsc sct msc pif scr cpl hta ps1 psm1 psc1 ps1xml msh msh1 msh2 mshxml py pyc pyw pyz pyzw rb pl '
    + 'msi msp mst msix msixbundle appx appxbundle appinstaller application appref-ms xbap gadget diagcab diagcfg diagpkg inf ins isp reg '
    + 'lnk url website scf library-ms search-ms searchconnector-ms settingcontent-ms appcontent-ms theme themepack desktopthemepack chm hlp iso img vhd vhdx xll wll xlam ppam dll ocx sys drv job rdp'),
  darwin: list('app command tool terminal workflow action pkg mpkg dmg iso scpt scptd osax prefpane saver kext qlgenerator mdimporter plugin appex service mobileconfig configprofile provisionprofile '
    + 'fileloc inetloc webloc url afploc ftploc vncloc networkconnect shortcut xip jnilib dylib'),
  linux: list('desktop appimage run bin out deb rpm snap flatpak flatpakref flatpakrepo pkg kdelnk autorun exe msi bat'),
}

/** The ending as the system sees it: Windows does not see dots and blanks at the end, and a name can have a second stream behind a colon. */
function endingOf(path: string, platform: NodeJS.Platform): string {
  let name = basename(path)
  if (platform === 'win32') name = name.replace(/^.*[\\/]/, '').replace(/::?\$data$/i, '').replace(/[. ]+$/, '')
  return extname(name.startsWith('.') ? `x${name}` : name).slice(1).toLowerCase()
}

/** A program by what stands at its beginning: `#!`, and the programs of Linux and macOS. */
function beginsLikeAProgram(path: string): boolean {
  const first = Buffer.alloc(4)
  let file: number | undefined
  try {
    file = openSync(path, 'r')
    if (readSync(file, first, 0, 4, 0) < 2) return false
  } catch {
    // Nobody may read it, and the system may start it
    return true
  } finally {
    if (file !== undefined) closeSync(file)
  }
  return first.toString('latin1', 0, 2) === '#!' || ['7f454c46', 'feedface', 'feedfacf', 'cefaedfe', 'cffaedfe', 'cafebabe', 'bebafeca'].includes(first.toString('hex'))
}

/** `path` with its links followed: a link is called what it likes. */
export function opensAsAProgram(path: string, platform: NodeJS.Platform = process.platform): boolean {
  const ending = endingOf(path, platform)
  const is = EVERYWHERE.has(ending) || (BY_SYSTEM[platform] ?? BY_SYSTEM.linux!).has(ending)
  let found: ReturnType<typeof statSync>
  try {
    found = statSync(path)
  } catch {
    return is
  }
  // Only macOS has programs that are folders
  if (found.isDirectory()) return is && platform === 'darwin'
  if (is || platform === 'win32') return is
  // The right to run it, and it looks like something that runs: macOS starts that in a Terminal, whatever its name
  return found.isFile() && (found.mode & 0o111) !== 0 && beginsLikeAProgram(path)
}
