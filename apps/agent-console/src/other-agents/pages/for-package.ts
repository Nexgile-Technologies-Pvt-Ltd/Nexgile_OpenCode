import { withLateTexts } from '../../i18n/index.ts'

/** Loaded when somebody asks for the file: few people do. */
export const FOR_PACKAGE = { path: 'a2a/for-package', load: async () => (await withLateTexts(import('./ForPackage.tsx'), 'a2a', 'mcp')).ForPackage }
