/**
 * The styles of the documents' editor (`editor.css`) come with the first page that can show a document, not with the
 * app's own, which everybody loads before the first page.
 *
 * They stand right behind the app's own all the same, whatever pages were open before: the styles of a page
 * (`document-frame.css`, `thumb.css` and others) change them with rules of the same weight, so they must come later.
 * Imported by a module, they would stand where the order of the visited pages puts them.
 */
const APP_STYLES = 'link[rel="stylesheet"], style[data-vite-dev-id$="/src/index.css"]'

let loading: Promise<void> | undefined

function load(): Promise<void> {
  loading ??= import('./editor.css?url').then(({ default: href }) => new Promise<void>((resolve, reject) => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = href
    link.onload = () => resolve()
    link.onerror = () => {
      link.remove()
      // The words of Vite for a file of styles that is gone, which `lazy-part.tsx` knows
      reject(new Error(`Unable to preload CSS for ${link.href}`))
    }
    const app = document.head.querySelector(APP_STYLES)
    if (app) app.after(link)
    else document.head.append(link)
  })).catch((error: unknown) => {
    loading = undefined
    throw error
  })
  return loading
}

/** A page that shows documents, with the editor's styles. */
export const withEditorStyles = <Page>(page: () => Promise<Page>) => async (): Promise<Page> => (await Promise.all([page(), load()]))[0]
