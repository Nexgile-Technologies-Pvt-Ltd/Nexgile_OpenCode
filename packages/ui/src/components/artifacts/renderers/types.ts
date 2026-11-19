/**
 * What the artifact viewer (ART-16, #249) hands a renderer: the registry's own types, under the
 * names these renderers use. The viewer owns the header (Copy, Download, Export), the theme
 * switch, zoom, fullscreen and the loading/unknown/too-large/unreadable states; a renderer only
 * draws `content`.
 */
export type { ArtifactRendererProps, ArtifactRenderSurface as ArtifactRendererSurface } from '../renderer-registry'
