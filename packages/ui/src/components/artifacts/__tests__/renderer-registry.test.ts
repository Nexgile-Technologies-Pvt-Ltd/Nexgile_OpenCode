import { afterEach, describe, expect, it } from 'bun:test'
import {
  artifactDownloadExtension,
  getArtifactRenderer,
  registerArtifactRenderer,
  registeredArtifactTypes,
  resetArtifactRenderersForTests,
} from '../renderer-registry'

const Doc = () => null
const Doc2 = () => null

describe('artifact renderer registry (#249)', () => {
  afterEach(() => resetArtifactRenderersForTests())

  it('knows no type until one is registered, so an unknown type shows the designed state', () => {
    expect(getArtifactRenderer('doc')).toBeUndefined()
    registerArtifactRenderer('doc', Doc, { label: 'Document' })
    expect(getArtifactRenderer('doc')?.component).toBe(Doc)
    expect(getArtifactRenderer('doc')?.label).toBe('Document')
    expect(getArtifactRenderer('whiteboard')).toBeUndefined()
    expect(registeredArtifactTypes()).toEqual(['doc'])
  })

  it('a later registration replaces an earlier one; removing the earlier does not remove the later', () => {
    const offFirst = registerArtifactRenderer('doc', Doc)
    registerArtifactRenderer('doc', Doc2)
    offFirst()
    expect(getArtifactRenderer('doc')?.component).toBe(Doc2)
  })

  it('unregisters', () => {
    const off = registerArtifactRenderer('svg', Doc)
    off()
    expect(getArtifactRenderer('svg')).toBeUndefined()
  })

  it('refuses an empty type', () => {
    expect(() => registerArtifactRenderer('', Doc)).toThrow()
  })

  it('names the download extension by type, language and registration', () => {
    expect(artifactDownloadExtension('doc')).toBe('md')
    expect(artifactDownloadExtension('html')).toBe('html')
    expect(artifactDownloadExtension('code', 'TypeScript')).toBe('ts')
    expect(artifactDownloadExtension('code', 'bash')).toBe('sh')
    expect(artifactDownloadExtension('code', 'klingon')).toBe('txt')
    expect(artifactDownloadExtension('mystery')).toBe('txt')
    registerArtifactRenderer('sheet', Doc, { extension: 'csv' })
    expect(artifactDownloadExtension('sheet')).toBe('csv')
  })
})

describe('slides and data registrations', () => {
  it('registers slides (downloads as JSON) and data', async () => {
    resetArtifactRenderersForTests()
    const { registerSlidesAndDataRenderers } = await import('../renderers/slides-and-data')
    const off = registerSlidesAndDataRenderers()
    expect(getArtifactRenderer('slides')?.label).toBe('Slides')
    expect(artifactDownloadExtension('slides')).toBe('json')
    expect(getArtifactRenderer('data')?.label).toBe('Data')
    off()
    expect(getArtifactRenderer('slides')).toBeUndefined()
    expect(getArtifactRenderer('data')).toBeUndefined()
  })
})
