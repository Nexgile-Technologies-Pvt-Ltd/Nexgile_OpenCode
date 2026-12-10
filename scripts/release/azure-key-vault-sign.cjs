/**
 * electron-builder's sign hook for a Windows certificate whose private key lives in Azure Key Vault Premium, a
 * cloud HSM (DSK-02's method for a company that cannot use Artifact Signing). `scripts/release/signing.ts` points
 * `win.signtoolOptions.sign` here when NEXGILE_AZURE_KEY_VAULT_URL is set, and electron-builder calls `sign` for
 * each file it signs: the installers, the uninstaller and `Nexgile Code.exe`.
 *
 * It runs AzureSignTool, which sends Key Vault the file's digest and writes the signature it gets back, so the key
 * never leaves the HSM and a GitHub-hosted Windows runner can sign. release.yml installs the tool with
 * `dotnet tool install --global AzureSignTool --version 7.0.1`; NEXGILE_AZURE_SIGN_TOOL names another program.
 *
 * The client secret is passed on AzureSignTool's command line, so nothing here prints that command line: a
 * failure names the file and the exit code only (AzureSignTool's own output, above it, never shows the secret).
 *
 * Plain CommonJS because electron-builder loads it with Node, not Bun.
 */
'use strict'

const { spawnSync } = require('node:child_process')

/** electron-builder's own default RFC 3161 server, used when `signtoolOptions.rfc3161TimeStampServer` is unset */
const DEFAULT_TIMESTAMP_URL = 'http://timestamp.digicert.com'
const DEFAULT_TOOL = 'azuresigntool'

/** @param {Record<string, string | undefined>} env @param {string} name */
function required(env, name) {
  const value = env[name] && env[name].trim()
  if (!value) throw new Error(`${name} is not set, so the Azure Key Vault signing method cannot sign (docs/release.md, "Windows: Authenticode")`)
  return value
}

/**
 * AzureSignTool's arguments for one file.
 * @param {{ path: string, name?: string, site?: string | null, options?: { signtoolOptions?: { rfc3161TimeStampServer?: string | null } | null } }} configuration
 * @param {Record<string, string | undefined>} env
 * @returns {string[]}
 */
function azureSignToolArgs(configuration, env) {
  const timestamp = (configuration.options && configuration.options.signtoolOptions && configuration.options.signtoolOptions.rfc3161TimeStampServer) || DEFAULT_TIMESTAMP_URL
  const args = [
    'sign',
    '--azure-key-vault-url', required(env, 'NEXGILE_AZURE_KEY_VAULT_URL'),
    '--azure-key-vault-certificate', required(env, 'NEXGILE_AZURE_KEY_VAULT_CERTIFICATE'),
    '--azure-key-vault-tenant-id', required(env, 'AZURE_TENANT_ID'),
    '--azure-key-vault-client-id', required(env, 'AZURE_CLIENT_ID'),
    '--azure-key-vault-client-secret', required(env, 'AZURE_CLIENT_SECRET'),
    '--file-digest', 'sha256',
    '--timestamp-rfc3161', timestamp,
    '--timestamp-digest', 'sha256',
  ]
  if (configuration.name) args.push('--description', configuration.name)
  if (configuration.site) args.push('--description-url', configuration.site)
  args.push('--verbose', configuration.path)
  return args
}

/**
 * electron-builder's `sign` hook. It is called once per file and hash; signing.ts asks for SHA-256 only, and a
 * SHA-1 pass (electron-builder's default when no hash is configured) is skipped, since Windows no longer needs it
 * and a second signature would be a second Key Vault call.
 * @param {{ path: string, hash?: string, name?: string, site?: string | null, options?: object }} configuration
 * @param {unknown} [_packager]
 * @param {{ env?: Record<string, string | undefined>, run?: typeof spawnSync }} [deps] for tests
 */
async function sign(configuration, _packager, deps = {}) {
  if (configuration.hash && configuration.hash !== 'sha256') return
  const env = deps.env || process.env
  const run = deps.run || spawnSync
  const tool = (env.NEXGILE_AZURE_SIGN_TOOL && env.NEXGILE_AZURE_SIGN_TOOL.trim()) || DEFAULT_TOOL
  const args = azureSignToolArgs(configuration, env)
  const result = run(tool, args, { stdio: 'inherit', windowsHide: true })
  if (result.error) {
    const reason = /** @type {NodeJS.ErrnoException} */ (result.error).code || 'it did not start'
    throw new Error(`Could not run ${tool} to sign ${configuration.path} (${reason}). Install it with "dotnet tool install --global AzureSignTool --version 7.0.1" (docs/release.md)`)
  }
  if (result.status !== 0) {
    const ending = result.status === null ? `stopped by ${result.signal}` : `exit code ${result.status}`
    throw new Error(`${tool} could not sign ${configuration.path} (${ending}); its output is above`)
  }
}

module.exports = { sign, azureSignToolArgs, DEFAULT_TIMESTAMP_URL }
