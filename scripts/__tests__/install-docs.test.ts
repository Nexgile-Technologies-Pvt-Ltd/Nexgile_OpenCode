/**
 * scripts/ci/install-docs.ts: the install guide's commands, read from the guide for its scripted walk on clean runners
 * (DSK-09 #377, apps/electron/e2e/install-docs.e2e.ts). Run on the real guide, so a guide that loses a command the walk
 * follows fails here before a runner is started.
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { commentOf, dataFolders, docBlocks, docLine, installDocsPlan, installDocsWanted, InstallDocsError, withoutComment } from '../ci/install-docs'
import { DOCS_DIR } from '../check-install-links'

const GUIDE = readFileSync(join(DOCS_DIR, 'installing.md'), 'utf8')
const ORIGIN = 'http://127.0.0.1:8787'

describe('the guide read as blocks', () => {
  it('gives each code block its headings and language', () => {
    const blocks = docBlocks('# Guide\n\n## Linux\n\n```bash\nsudo apt install ./a.deb   # Ubuntu\n```\n\n## Uninstall\n\n### Windows\n\n```powershell\n& "C:\\x.exe" /S\n```\n')
    expect(blocks).toEqual([
      { headings: ['Guide', 'Linux'], lang: 'bash', lines: ['sudo apt install ./a.deb   # Ubuntu'] },
      { headings: ['Guide', 'Uninstall', 'Windows'], lang: 'powershell', lines: ['& "C:\\x.exe" /S'] },
    ])
    expect(docLine(blocks, 'Uninstall > Windows', 'powershell', /\/S/)).toBe('& "C:\\x.exe" /S')
    expect(() => docLine(blocks, 'Windows', 'bash', /x/)).toThrow('installing.md has no bash line matching /x/ under "Windows"')
    expect(() => docBlocks('## A\n```bash\nls\n')).toThrow('a code block under "A" is not closed')
  })

  it('drops a trailing comment but not a # inside quotes', () => {
    expect(withoutComment('sudo apt remove nexgile-code        # .deb')).toBe('sudo apt remove nexgile-code')
    expect(withoutComment('echo "a # b" # c')).toBe('echo "a # b"')
    expect(withoutComment('# Linux')).toBe('# Linux')
    expect(commentOf('sha256sum --check SHA256SUMS   # on macOS: shasum -a 256 --check SHA256SUMS')).toBe('on macOS: shasum -a 256 --check SHA256SUMS')
  })
})

describe('the walk on each computer', () => {
  it('Linux x64: the install script, the checks, the .deb, the AppImage and their removal', () => {
    const plan = installDocsPlan(GUIDE, { platform: 'linux', arch: 'x64', origin: ORIGIN })
    expect(plan.installScript).toEqual({ shell: 'bash', command: `curl -fsSL ${ORIGIN}/install-app.sh | bash` })
    expect(plan.checkDownload).toEqual([
      'gpg --import nexgile-code-release-key.asc',
      'gpg --verify SHA256SUMS.asc SHA256SUMS',
      'sha256sum --check --ignore-missing SHA256SUMS',
    ])
    expect(plan.windowsHash).toBeNull()
    expect(plan.install).toEqual(['sudo apt install ./Nexgile-Code-x64.deb'])
    expect(plan.appImage).toEqual(['chmod +x Nexgile-Code-x64.AppImage', './Nexgile-Code-x64.AppImage'])
    expect(plan.uninstall).toEqual(['sudo apt remove nexgile-code'])
    expect(plan.removeData).toEqual({ shell: 'bash', command: 'rm -rf ~/.nexgile-opencode ~/.config/@nexgile/electron ~/.cache/@nexgileelectron-updater' })
  })

  it('macOS arm64: shasum from the comment, the arm64 files, no install or uninstall commands (the DMG and the Trash)', () => {
    const plan = installDocsPlan(GUIDE, { platform: 'darwin', arch: 'arm64', origin: ORIGIN })
    expect(plan.installScript.command).toBe(`curl -fsSL ${ORIGIN}/install-app.sh | bash`)
    expect(plan.checkDownload[2]).toBe('shasum -a 256 --check --ignore-missing SHA256SUMS')
    expect(plan.install).toEqual([])
    expect(plan.uninstall).toEqual([])
    expect(plan.removeData.command).toStartWith('rm -rf ~/.nexgile-opencode "$HOME/Library/Application Support/@nexgile/electron"')
    expect(dataFolders(plan.removeData.command, '/Users/runner')).toEqual([
      '/Users/runner/.nexgile-opencode',
      '/Users/runner/Library/Application Support/@nexgile/electron',
      '/Users/runner/Library/Logs/@nexgile/electron',
      '/Users/runner/Library/Caches/@nexgileelectron-updater',
    ])
  })

  it('Windows x64 and arm64: PowerShell throughout, per user then all users, the matching uninstallers', () => {
    const plan = installDocsPlan(GUIDE, { platform: 'win32', arch: 'x64', origin: ORIGIN })
    expect(plan.installScript).toEqual({ shell: 'powershell', command: `irm ${ORIGIN}/install-app.ps1 | iex` })
    expect(plan.windowsHash).toBe('(Get-FileHash .\\Nexgile-Code-x64.exe -Algorithm SHA256).Hash')
    // Run as typed in PowerShell, in the folder with the download (PowerShell runs nothing from it without .\)
    expect(plan.install).toEqual(['.\\Nexgile-Code-x64.exe /S /currentuser', '.\\Nexgile-Code-x64.exe /S /allusers'])
    expect(plan.uninstall).toEqual([
      '& "$env:LOCALAPPDATA\\Programs\\Nexgile Code\\Uninstall Nexgile Code.exe" /S',
      '& "C:\\Program Files\\Nexgile Code\\Uninstall Nexgile Code.exe" /S',
    ])
    expect(plan.removeData.shell).toBe('powershell')
    const env = { USERPROFILE: 'C:\\Users\\runner', APPDATA: 'C:\\Users\\runner\\AppData\\Roaming', LOCALAPPDATA: 'C:\\Users\\runner\\AppData\\Local' }
    expect(dataFolders(plan.removeData.command, 'C:\\Users\\runner', env)).toEqual([
      'C:\\Users\\runner\\.nexgile-opencode',
      'C:\\Users\\runner\\AppData\\Roaming\\@nexgile\\electron',
      'C:\\Users\\runner\\AppData\\Local\\@nexgileelectron-updater',
    ])
    expect(() => dataFolders(plan.removeData.command, 'C:\\Users\\runner', {})).toThrow('uses $env:USERPROFILE, which is not set')
    expect(installDocsPlan(GUIDE, { platform: 'win32', arch: 'arm64', origin: ORIGIN }).install[0]).toBe('.\\Nexgile-Code-arm64.exe /S /currentuser')
  })

  it('Windows: the uninstall section names the command folder install-app.ps1 adds, which the uninstaller leaves (DSK-02)', () => {
    // The walk sees it left behind (install-docs.e2e.ts, "the script's command folder"); the guide must say how to remove it
    const script = readFileSync(join(import.meta.dir, '..', 'install-app.ps1'), 'utf8')
    const binDir = /^\$binDir = "\$env:LOCALAPPDATA\\(.+)"$/m.exec(script)?.[1]
    expect(binDir).toBe('Nexgile Code\\bin')
    const uninstallWindows = /^## Uninstall\n[\s\S]*?^### Windows\n([\s\S]*?)^##/m.exec(GUIDE)?.[1] ?? ''
    expect(uninstallWindows).toContain(`\`%LOCALAPPDATA%\\${binDir}\``)
    expect(uninstallWindows).toContain('**Path**')
  })

  it('stops with the section when the guide loses a command the walk follows', () => {
    const noRemove = GUIDE.replace(/sudo apt remove nexgile-code/g, 'sudo apt purge nexgile-code')
    expect(() => installDocsPlan(noRemove, { platform: 'linux', arch: 'x64', origin: ORIGIN })).toThrow(new InstallDocsError('installing.md has no bash line matching /apt remove/ under "Uninstall > Linux"'))
    const noMac = GUIDE.replace(/# on macOS: [^\n]*/, '')
    expect(() => installDocsPlan(noMac, { platform: 'darwin', arch: 'arm64', origin: ORIGIN })).toThrow('names no macOS checksum command')
    const noData = GUIDE.replace('# Linux\nrm -rf', '# Linux\nrm -r')
    expect(() => installDocsPlan(noData, { platform: 'linux', arch: 'x64', origin: ORIGIN })).toThrow('"Remove your data" has no rm -rf line under "# Linux"')
  })
})

describe('where the walk may run', () => {
  it('only on a GitHub runner that names it, or when asked for by name', () => {
    expect(installDocsWanted({})).toBe(false)
    expect(installDocsWanted({ E2E_FILES: 'install-docs.e2e.ts' })).toBe(false)
    expect(installDocsWanted({ E2E_FILES: 'docs.e2e.ts install-docs.e2e.ts', GITHUB_ACTIONS: 'true' })).toBe(true)
    expect(installDocsWanted({ E2E_FILES: 'apps/electron/e2e/install-docs.e2e.ts', GITHUB_ACTIONS: 'true' })).toBe(true)
    expect(installDocsWanted({ E2E_FILES: 'my-install-docs.e2e.ts', GITHUB_ACTIONS: 'true' })).toBe(false)
    expect(installDocsWanted({ E2E_FILES: '', GITHUB_ACTIONS: 'true' })).toBe(false)
    expect(installDocsWanted({ NEXGILE_E2E_INSTALL_DOCS: '1' })).toBe(true)
  })
})
