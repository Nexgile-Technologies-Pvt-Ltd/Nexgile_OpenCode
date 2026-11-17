/**
 * Installing the Office add-ins on this computer:
 * - trust the bridge's local certificate authority (macOS login keychain, Windows user root
 *   store, Linux browsers' NSS database when certutil is installed), and
 * - sideload the manifests (macOS: Office's "wef" folders; Windows: the WEF\Developer registry
 *   key). Elsewhere, and for Office on the web, the user uploads the manifest file
 *   (Insert → Add-ins → Upload My Add-in).
 */

import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, copyFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, posix } from 'node:path'
import type { OfficeHost, OfficeInstallResult } from '@nexgile/shared/office'
import { OFFICE_HOSTS, OFFICE_HOST_LABELS } from '@nexgile/shared/office'
import { CA_COMMON_NAME } from './certs'
import { OFFICE_ADDIN_IDS, buildOfficeManifest, officeManifestFileName } from './manifest'

type Runner = (file: string, args: string[]) => Promise<{ stdout: string; stderr: string }>

const defaultRunner: Runner = (file, args) => new Promise((resolve, reject) => {
  execFile(file, args, { timeout: 120_000, windowsHide: true }, (error, stdout, stderr) => {
    if (error) reject(Object.assign(error, { stderr: String(stderr) }))
    else resolve({ stdout: String(stdout), stderr: String(stderr) })
  })
})

export interface InstallEnv {
  platform?: NodeJS.Platform
  home?: string
  run?: Runner
}

/** Writes both manifests for the port (they embed the task pane URL); returns their paths. */
export function writeOfficeManifests(dir: string, port: number, appVersion?: string): Record<OfficeHost, string> {
  mkdirSync(dir, { recursive: true })
  const out = {} as Record<OfficeHost, string>
  for (const host of OFFICE_HOSTS) {
    const path = join(dir, officeManifestFileName(host))
    writeFileSync(path, buildOfficeManifest(host, port, appVersion))
    out[host] = path
  }
  return out
}

export function trustCertificateCommand(caPath: string, env: InstallEnv = {}): { file: string; args: string[] } | null {
  const platform = env.platform ?? process.platform
  const home = env.home ?? homedir()
  // macOS and Linux paths whatever the host (the same there; a Windows host would write `\`)
  if (platform === 'darwin') return { file: 'security', args: ['add-trusted-cert', '-r', 'trustRoot', '-k', posix.join(home, 'Library', 'Keychains', 'login.keychain-db'), caPath] }
  if (platform === 'win32') return { file: 'certutil', args: ['-user', '-addstore', 'Root', caPath] }
  // Linux: Chrome/Chromium and (with policies) Firefox read the user's NSS database.
  return { file: 'certutil', args: ['-d', `sql:${posix.join(home, '.pki', 'nssdb')}`, '-A', '-t', 'C,,', '-n', CA_COMMON_NAME, '-i', caPath] }
}

function shellQuote(args: string[]): string {
  return args.map(a => (/^[\w@%+=:,./-]+$/.test(a) ? a : `"${a.replace(/(["\\$`])/g, '\\$1')}"`)).join(' ')
}

export async function trustOfficeCertificate(caPath: string, env: InstallEnv = {}): Promise<OfficeInstallResult> {
  const platform = env.platform ?? process.platform
  const run = env.run ?? defaultRunner
  const cmd = trustCertificateCommand(caPath, env)!
  const command = shellQuote([cmd.file, ...cmd.args])
  if (platform === 'linux') {
    mkdirSync(join(env.home ?? homedir(), '.pki', 'nssdb'), { recursive: true })
  }
  try {
    await run(cmd.file, cmd.args)
    const where = platform === 'darwin' ? 'your login keychain' : platform === 'win32' ? 'your Windows certificate store' : 'your browser certificate store (Chrome and Chromium)'
    return { ok: true, message: `The Nexgile Code certificate is now trusted in ${where}. Restart Office (or your browser) if it is open.`, command }
  } catch (error) {
    const err = error as NodeJS.ErrnoException & { stderr?: string }
    if (platform === 'linux' && err.code === 'ENOENT') {
      return {
        ok: false,
        message: 'certutil is not installed. Install the NSS tools (for example "sudo apt install libnss3-tools"), then run this command, or import the certificate in your browser settings (Certificates → Authorities → Import).',
        command,
      }
    }
    if (platform === 'win32') {
      // certutil -user -addstore Root always shows Windows' Security Warning and waits for it
      const out = `${err.stderr ?? ''}\n${(err as { stdout?: string }).stdout ?? ''}\n${err.message ?? ''}`
      if (/cancel+ed by the user|0x800704c7/i.test(out)) {
        return { ok: false, message: 'The certificate was not trusted: No was chosen in the Windows Security Warning. Click Trust certificate again and choose Yes.', command }
      }
      const killed = err as { killed?: boolean; signal?: string | null }
      if (killed.killed || killed.signal) {
        return { ok: false, message: 'Windows asked you to confirm the certificate and got no answer in time. Click Trust certificate again and choose Yes in the Security Warning window (it may be behind other windows), or run this command yourself:', command }
      }
    }
    const detail = (err.stderr || err.message || '').trim().split('\n').slice(-1)[0]
    return { ok: false, message: `Could not trust the certificate automatically${detail ? ` (${detail})` : ''}. Run this command yourself:`, command }
  }
}

const MAC_CONTAINERS: Record<OfficeHost, string> = { excel: 'com.microsoft.Excel', powerpoint: 'com.microsoft.Powerpoint' }

/** Sideloads the add-ins into desktop Office (macOS and Windows). */
export async function installOfficeAddins(manifests: Record<OfficeHost, string>, env: InstallEnv = {}): Promise<OfficeInstallResult> {
  const platform = env.platform ?? process.platform
  const home = env.home ?? homedir()
  const run = env.run ?? defaultRunner

  if (platform === 'darwin') {
    const installed: string[] = []
    for (const host of OFFICE_HOSTS) {
      const container = join(home, 'Library', 'Containers', MAC_CONTAINERS[host])
      if (!existsSync(container)) continue
      const wef = join(container, 'Data', 'Documents', 'wef')
      mkdirSync(wef, { recursive: true })
      copyFileSync(manifests[host], join(wef, officeManifestFileName(host)))
      installed.push(OFFICE_HOST_LABELS[host])
    }
    if (installed.length === 0) return { ok: false, message: 'Excel and PowerPoint were not found. Install Microsoft Office, open Excel or PowerPoint once, then try again.' }
    return { ok: true, message: `Installed in ${installed.join(' and ')}. Restart ${installed.length > 1 ? 'them' : 'it'}, then open Home → Add-ins (or Insert → My Add-ins → Developer Add-ins) and choose Nexgile Code.` }
  }

  if (platform === 'win32') {
    try {
      for (const host of OFFICE_HOSTS) {
        await run('reg', ['add', 'HKCU\\Software\\Microsoft\\Office\\16.0\\WEF\\Developer', '/v', OFFICE_ADDIN_IDS[host], '/t', 'REG_SZ', '/d', manifests[host], '/f'])
      }
      return { ok: true, message: 'Installed for Excel and PowerPoint. Restart them, then choose Home → Add-ins → Nexgile Code (under Developer Add-ins).' }
    } catch (error) {
      return { ok: false, message: `Could not register the add-ins: ${(error as Error).message}` }
    }
  }

  return {
    ok: false,
    message: 'Desktop Office is not available on this system. In Office on the web, open a workbook or presentation, choose Home → Add-ins → More Add-ins → Upload My Add-in, and pick the manifest file.',
  }
}

/** Removes the sideloaded add-ins (macOS and Windows). */
export async function uninstallOfficeAddins(env: InstallEnv = {}): Promise<void> {
  const platform = env.platform ?? process.platform
  const home = env.home ?? homedir()
  const run = env.run ?? defaultRunner
  if (platform === 'darwin') {
    const { rmSync } = await import('node:fs')
    for (const host of OFFICE_HOSTS) {
      rmSync(join(home, 'Library', 'Containers', MAC_CONTAINERS[host], 'Data', 'Documents', 'wef', officeManifestFileName(host)), { force: true })
    }
  } else if (platform === 'win32') {
    for (const host of OFFICE_HOSTS) {
      await run('reg', ['delete', 'HKCU\\Software\\Microsoft\\Office\\16.0\\WEF\\Developer', '/v', OFFICE_ADDIN_IDS[host], '/f']).catch(() => {})
    }
  }
}
