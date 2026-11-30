/**
 * Browser entry of the inline preview assets tests (WEB-09): `inlinePreviewAssets` with a fake
 * reader over a map of files that logs every size and read it is asked for, and a way to draw the
 * result the way the overlay does (scripts on, its own opaque origin, the no-network policy), on
 * `window.__inline` (then `__sandboxReady`, which `openSandbox` waits for).
 */
import { inlinePreviewAssets, type PreviewAssetLimits } from '../../../components/overlay/inline-preview-assets'
import { prepareHtmlPreview } from '../../../components/overlay/html-preview-frame'

export interface FakeFile {
  text?: string
  base64?: string
  /** The read fails the way the web host's read limit fails. */
  tooLargeOnRead?: boolean
  /** The size says more than the read gives (a file that changed in between). */
  size?: number
}

export interface InlineRun {
  html: string
  inlined: number
  skipped: Array<{ ref: string; reason: string }>
  sized: string[]
  read: string[]
  ms: number
}

function bytesOf(file: FakeFile): Uint8Array {
  if (file.base64 !== undefined) return Uint8Array.from(atob(file.base64), char => char.charCodeAt(0))
  return new TextEncoder().encode(file.text ?? '')
}

async function run(html: string, folder: string, files: Record<string, FakeFile>, limits?: PreviewAssetLimits, latencyMs = 0): Promise<InlineRun> {
  const sized: string[] = []
  const read: string[] = []
  const wait = () => new Promise(resolve => setTimeout(resolve, latencyMs))
  const started = performance.now()
  const result = await inlinePreviewAssets(html, folder, {
    async size(path) {
      sized.push(path)
      await wait()
      const file = files[path]
      return file ? (file.size ?? bytesOf(file).length) : null
    },
    async read(path) {
      read.push(path)
      await wait()
      const file = files[path]
      if (!file) return null
      if (file.tooLargeOnRead) throw Object.assign(new Error('too large'), { code: 'file_too_large' })
      return bytesOf(file)
    },
  }, limits)
  return { ...result, sized, read, ms: performance.now() - started }
}

/** Draws `html` in a frame as the overlay does; resolves once it loaded. */
function render(html: string): Promise<void> {
  document.querySelector('iframe')?.remove()
  const frame = document.createElement('iframe')
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.style.width = '800px'
  frame.style.height = '600px'
  // Policy violations inside the frame, reported by a script that runs before the page's own
  const watch = '<script>document.addEventListener("securitypolicyviolation", function (e) { (window.__violations = window.__violations || []).push(e.violatedDirective + " " + e.blockedURI) })</script>'
  const page = prepareHtmlPreview(html, true, { reportSize: false, inlinedAssets: true })
  frame.srcdoc = page.replace(/(<base[^>]*>)/i, `$1${watch}`)
  const loaded = new Promise<void>(resolve => frame.addEventListener('load', () => resolve(), { once: true }))
  document.body.appendChild(frame)
  return loaded
}

;(window as unknown as { __inline: unknown }).__inline = { run, render }
;(window as unknown as { __sandboxReady: boolean }).__sandboxReady = true
