/**
 * Keeps the styles of the diff viewer (`@pierre/diffs`) in a build.
 *
 * The library registers its element `<diffs-container>`, which carries all its styles, in a module of its own, and holds
 * on to that module by nothing but a constant it exports. Its package.json calls every module free of side effects
 * (the file it excepts does not exist). Rolldown (Vite 8) writes the constant's value where it is read and leaves the
 * module out, so each diff of a built app was plain text: no colours, no marks of added and removed lines.
 */
import type { Plugin } from 'vite'

const ELEMENT = /[\\/]@pierre[\\/]diffs[\\/]dist[\\/]components[\\/]web-components\.js(?:\?|$)/
const VIEWER = /[\\/]@pierre[\\/]diffs[\\/]dist[\\/]components[\\/]FileDiff\.js(?:\?|$)/

export function keepDiffStyles(): Plugin {
  return {
    name: 'nexgile:keep-diff-styles',
    apply: 'build',
    transform: {
      filter: { id: ELEMENT },
      handler(code) {
        return { code, map: null, moduleSideEffects: true }
      },
    },
    generateBundle(_options, bundle) {
      const isIn = (module: RegExp) => Object.values(bundle).some(file => file.type === 'chunk' && Object.keys(file.modules).some(id => module.test(id)))
      if (isIn(VIEWER) && !isIn(ELEMENT)) this.error('The diff viewer is in this build without its styles: @pierre/diffs/dist/components/web-components.js was left out (scripts/build/keep-diff-styles.ts).')
    },
  }
}
