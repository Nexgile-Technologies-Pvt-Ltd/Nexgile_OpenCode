import { describe, expect, it } from 'bun:test'
import { classifyDeliverable, deliverableExtension } from '../deliverable-classification'
import { classifyFile } from '../file-classification'

describe('classifyDeliverable (ART-02 #235)', () => {
  it('a page opens rendered, an Office file previewed, documents and pictures as today', () => {
    expect(classifyDeliverable('/lib/report.html')).toBe('html')
    expect(classifyDeliverable('/lib/REPORT.HTM')).toBe('html')
    expect(classifyDeliverable('/lib/plan.docx')).toBe('office')
    expect(classifyDeliverable('/lib/numbers.xlsx')).toBe('office')
    expect(classifyDeliverable('/lib/deck.pptx')).toBe('office')
    expect(classifyDeliverable('/lib/summary.md')).toBe('markdown')
    expect(classifyDeliverable('/lib/scan.pdf')).toBe('pdf')
    expect(classifyDeliverable('/lib/chart.png')).toBe('image')
    expect(classifyDeliverable('/lib/data.csv')).toBe('other')
    expect(classifyDeliverable('/lib/old.doc')).toBe('other')
    expect(classifyDeliverable('/lib/Makefile')).toBe('other')
  })

  it('reads Windows paths, and a dot in a folder name is not an extension', () => {
    expect(classifyDeliverable('C:\\Users\\me\\Library\\report.html')).toBe('html')
    expect(deliverableExtension('C:\\my.folder\\README')).toBe('')
    expect(deliverableExtension('/my.folder/README')).toBe('')
  })

  it('leaves chat links alone: an .html link still classifies as code', () => {
    expect(classifyFile('/src/index.html').type).toBe('code')
    expect(classifyFile('/src/app.ts').type).toBe('code')
  })
})
