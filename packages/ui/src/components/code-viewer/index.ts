/**
 * Code viewer components for syntax highlighting and diff display.
 */

export { ShikiCodeViewer, type ShikiCodeViewerProps } from './ShikiCodeViewer'
export { ShikiDiffViewer, type ShikiDiffViewerProps } from './ShikiDiffViewer'
export { UnifiedDiffViewer, type UnifiedDiffViewerProps } from './UnifiedDiffViewer'
export { getDiffStats, getUnifiedDiffStats } from './diff-stats'
export { DiffViewerControls, type DiffViewerControlsProps } from './DiffViewerControls'
export { DiffSplitIcon, DiffUnifiedIcon, DiffBackgroundIcon } from './DiffIcons'
export { LANGUAGE_MAP, getLanguageFromPath, formatFilePath, truncateFilePath } from './language-map'
