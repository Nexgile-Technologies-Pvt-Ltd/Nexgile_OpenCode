/**
 * The editor that a workspace fetches (SHW-6): code-server, an open build of VS Code for the browser, as its publisher gives it out. docs/cloud/web-editor.md
 * holds the licences and how to go to another version.
 */
import type { LayerDescription } from '../layers/layer.ts'

const VERSION = '4.151.0'
const archive = (arch: string, sha256: string, bytes: number) => ({
  url: `https://github.com/coder/code-server/releases/download/v${VERSION}/code-server-${VERSION}-linux-${arch}.tar.gz`, sha256, bytes, top: `code-server-${VERSION}-linux-${arch}`,
})

export const WEB_EDITOR_LAYER: LayerDescription = {
  name: 'code-server',
  version: VERSION,
  unpackedBytes: 360 << 20,
  /**
   * What is not under an open licence, or would be a second agent in the workspace without the rules of ours: the assistant of another company with its
   * program (which would start by itself and take 220 MB of memory), the sign-in at that company, and a way out of the workspace through its servers.
   */
  leaves: [
    'lib/vscode/extensions/copilot',
    'lib/vscode/extensions/microsoft-authentication',
    'lib/vscode/extensions/tunnel-forwarding',
    'lib/vscode/node_modules/@microsoft/copilot-sdk-linux-x64',
    'lib/vscode/node_modules/@microsoft/copilot-sdk-linux-arm64',
  ],
  archives: {
    x64: archive('amd64', '91df6a8166151ff511b353a9e6b55eb07ac510c72f22d1ec2b6283e97a3bdd1a', 223_948_752),
    arm64: archive('arm64', 'c63a93feaf4f902ca3af7a0ce784777d0a0abbcfcf29376a722406696b75b4ef', 224_300_164),
  },
}

/** The store of the extensions. Its terms allow every editor to use it (docs/cloud/web-editor.md); the one of VS Code itself is for the makers' own programs only. */
export const EXTENSION_STORE = 'https://open-vsx.org'

/** Settings that everybody begins with. A person's own, and the workspace's, win. */
export const EDITOR_DEFAULTS: Readonly<Record<string, unknown>> = {
  'telemetry.telemetryLevel': 'off',
  'workbench.enableExperiments': false,
  'workbench.startupEditor': 'none',
  'workbench.tips.enabled': false,
  'workbench.welcomePage.walkthroughs.openOnInstall': false,
  'workbench.secondarySideBar.defaultVisibility': 'hidden',
  // The agents of the workspace are the platform's own, with its rights, approvals and limits
  'chat.disableAIFeatures': true,
  'chat.agentHost.enabled': false,
  'update.mode': 'none',
  'update.showReleaseNotes': false,
}

export const EDITOR_THEMES = { light: 'Light Modern', dark: 'Dark Modern' } as const
