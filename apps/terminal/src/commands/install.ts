/** `nexgile __install [folder for the link]`: the end of an installation. The version that is called becomes the one that is used (update/place.ts). */
import { basename, join } from 'node:path'
import { installedLib } from '../engine/start'
import { install } from '../update/place'

/** The line for the shell's own start file, so that the next terminal finds the program. */
export function pathLine(binDir: string, shell = basename(process.env.SHELL ?? 'sh')): string {
  const folder = process.env.HOME && binDir.startsWith(`${process.env.HOME}/`) ? `$HOME${binDir.slice(process.env.HOME.length)}` : binDir
  if (shell === 'fish') return `fish_add_path "${folder}"`
  const file = shell === 'zsh' ? '~/.zshrc' : shell === 'bash' ? (process.platform === 'darwin' ? '~/.bash_profile' : '~/.bashrc') : '~/.profile'
  return `echo 'export PATH="${folder}:$PATH"' >> ${file}`
}

export function installHere([binDir]: string[], lib = installedLib()): void {
  try {
    if (!lib) throw new Error('This is no installed program.')
    const { version, before, link, isOnPath } = install(lib, binDir ? { binDir } : {})
    const say = (...lines: string[]) => { process.stdout.write(`${lines.join('\n')}\n`) }
    say(before ? `nexgile ${before} is ${version} now.` : `nexgile ${version} is installed.`)
    if (!binDir) return
    if (link === 'other') say(`Another program lies in ${join(binDir, 'nexgile')}, and it stays there. Start this one with ${join(lib, '..', '..', '..', 'current', 'bin', 'nexgile')}, or move the other one away and install again.`)
    else if (!isOnPath) say(`Your shell does not look into ${binDir} yet. This line changes that for each new terminal:`, '', `  ${pathLine(binDir)}`, '')
    if (link !== 'other') say(`${isOnPath ? 'Start' : 'Then start'} it in the folder of your project: nexgile`)
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 1
  }
}
