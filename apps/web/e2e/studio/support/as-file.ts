/** Files that people take in and save (FLW-8): the parts of the dialogs, and archives and drawings as other programs write them. */
import type { Download, Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { savedAt } from '../../support/downloads.ts'
import { packAsFile } from '../../../../../packages/agent-spec/src/as-file/index.ts'
import { rawZip, type RawZipEntry } from '../../../../../packages/agent-spec/src/as-file/__tests__/raw-zip.ts'
import { en } from '../../support/session-checks.ts'
import type { TextFile } from './projects.ts'

export { rawZip }

export const dialog = (page: Page, name: 'studio-take-in' | 'studio-save-as-file' | 'studio-new-project') => page.locator(`[data-settings-dialog="${name}"]`)
export async function give(page: Page, name: string, content: string | Uint8Array): Promise<void> {
  await page.locator('[data-take-in-file]').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(content as string) })
}
export async function open(page: Page, action: 'saveAsFile' | 'takeIn'): Promise<void> {
  await page.getByRole('button', { name: en('studio.project.menu'), exact: true }).click()
  await page.locator(`[data-project-action="${action}"]`).click()
}

const bytesOf = (text: string) => new TextEncoder().encode(text)
export function archive(files: readonly TextFile[], as: 'zip' | 'tar.gz' = 'zip'): Uint8Array {
  const packed = packAsFile(new Map(files.map(({ path, content }) => [path, bytesOf(content)])), as)
  if (!packed.ok) throw new Error(JSON.stringify(packed.problems))
  return packed.file
}
/** As the Finder packs a folder: the folder around it, a shadow of each file, and what it remembers of the window. */
export const fromMac = (folder: string, files: readonly TextFile[]): Uint8Array => rawZip([
  { name: `${folder}/`, content: '', way: 0, madeBy: 19, rights: 0o40755 },
  { name: `${folder}/.DS_Store`, content: 'Bud1', later: true, madeBy: 19 },
  ...files.flatMap(({ path, content }): RawZipEntry[] => [
    { name: `${folder}/${path}`, content, later: true, madeBy: 19, rights: 0o100644 },
    { name: `__MACOSX/${folder}/${path.replace(/([^/]+)$/, '._$1')}`, content: 'Mac OS X', later: true, madeBy: 19 },
  ]),
])
/** As the Explorer packs one: names with "\", and what it keeps of the pictures. */
export const fromWindows = (folder: string, files: readonly TextFile[]): Uint8Array => rawZip([
  ...files.map(({ path, content }): RawZipEntry => ({ name: `${folder}\\${path.replaceAll('/', '\\')}`, content })),
  { name: `${folder}\\Thumbs.db`, content: 'thumbs' },
  { name: `${folder}\\desktop.ini`, content: '[.ShellClassInfo]' },
])

export const bytesIn = async (download: Download): Promise<Uint8Array> => new Uint8Array(await readFile(await savedAt(download)))

/** A procedure as a drawing program saves it: a question, a program, a choice between two ways, and a remark beside it. */
export const DRAWING = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="d" targetNamespace="urn:shop">
  <bpmn:process id="goods-back" name="Goods come back" isExecutable="false">
    <bpmn:startEvent id="s"><bpmn:outgoing>f1</bpmn:outgoing></bpmn:startEvent>
    <bpmn:userTask id="look" name="Look at the goods"><bpmn:incoming>f1</bpmn:incoming><bpmn:outgoing>f2</bpmn:outgoing></bpmn:userTask>
    <bpmn:exclusiveGateway id="whole" name="Are they whole?" default="f4"><bpmn:incoming>f2</bpmn:incoming><bpmn:outgoing>f3</bpmn:outgoing><bpmn:outgoing>f4</bpmn:outgoing></bpmn:exclusiveGateway>
    <bpmn:serviceTask id="pay" name="Pay the money back"><bpmn:incoming>f3</bpmn:incoming><bpmn:outgoing>f5</bpmn:outgoing></bpmn:serviceTask>
    <bpmn:userTask id="talk" name="Talk to the customer"><bpmn:incoming>f4</bpmn:incoming><bpmn:outgoing>f6</bpmn:outgoing></bpmn:userTask>
    <bpmn:endEvent id="e"><bpmn:incoming>f5</bpmn:incoming><bpmn:incoming>f6</bpmn:incoming></bpmn:endEvent>
    <bpmn:sequenceFlow id="f1" sourceRef="s" targetRef="look" />
    <bpmn:sequenceFlow id="f2" sourceRef="look" targetRef="whole" />
    <bpmn:sequenceFlow id="f3" name="Yes" sourceRef="whole" targetRef="pay"><bpmn:conditionExpression>\${whole == true}</bpmn:conditionExpression></bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="f4" name="No" sourceRef="whole" targetRef="talk" />
    <bpmn:sequenceFlow id="f5" sourceRef="pay" targetRef="e" />
    <bpmn:sequenceFlow id="f6" sourceRef="talk" targetRef="e" />
    <bpmn:textAnnotation id="n"><bpmn:text>Ask **Ben** what "whole" means for &lt;b&gt;shoes&lt;/b&gt;</bpmn:text></bpmn:textAnnotation>
    <bpmn:association id="a" sourceRef="n" targetRef="look" />
  </bpmn:process>
</bpmn:definitions>`
