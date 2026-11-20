/**
 * Charts and data artifacts (ART-34, #267): one SVG chart renderer shared by the dashboard viewer,
 * canvas chart elements, PowerPoint and image exports, plus the `data` artifact's spec and rules.
 */

export * from './chart-spec'
export * from './chart-svg'
export * from './chart-palette'
export * from './data-artifact'
export { ArtifactChart, type ArtifactChartProps } from './ArtifactChart'
export { DataArtifactRenderer, useDocumentScheme, type DataArtifactRendererProps } from './DataArtifactRenderer'
export * from './dashboard-layout'
