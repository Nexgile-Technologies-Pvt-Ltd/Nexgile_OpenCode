import { describe, expect, it } from 'bun:test'
import type { FileSearchResult } from '@nexgile/shared/protocol'
import { findLinkedFile } from '../linked-file'

const SHOP = '/home/ada/eShop'
const FILES = [
  'src/Ordering.API/Extensions/Extensions.cs',
  'src/Ordering.API/Program.cs',
  'src/Catalog.API/Extensions/Extensions.cs',
  'src/Catalog.API/Program.cs',
  'src/WebApp/Components/Pages/User/Orders.razor',
  'src/WebApp/Extensions/Extensions.cs',
  'tests/Ordering.API/Program.cs',
  'e2e/__tests__/cart.ts',
]

/** The search as the app does it: a folder that is not there has no files. */
const searchIn = (files: readonly string[], root = SHOP) => async (folder: string, name: string): Promise<FileSearchResult[]> =>
  files.map(file => `${root}/${file}`)
    .filter(path => path.startsWith(`${folder}/`) && path.split('/').pop()!.toLowerCase().includes(name.toLowerCase()))
    .map(path => ({ name: path.split('/').pop()!, path, type: 'file', relativePath: path.slice(folder.length + 1) }))

const find = (path: string, search = searchIn(FILES)) => findLinkedFile({ path, folder: SHOP, search })

describe('findLinkedFile', () => {
  it('opens the file that is where the link points', async () => {
    expect(await find('src/Ordering.API/Program.cs')).toEqual({ kind: 'file', path: `${SHOP}/src/Ordering.API/Program.cs` })
    expect(await find(`${SHOP}/src/Catalog.API/Program.cs`)).toEqual({ kind: 'file', path: `${SHOP}/src/Catalog.API/Program.cs` })
  })

  it('finds the only file of a name, in the written folder or anywhere, and says where', async () => {
    const orders = 'src/WebApp/Components/Pages/User/Orders.razor'
    expect(await find('Orders.razor')).toEqual({ kind: 'file', path: `${SHOP}/${orders}`, closest: orders })
    expect(await find('e2e/cart.ts')).toEqual({ kind: 'file', path: `${SHOP}/e2e/__tests__/cart.ts`, closest: '__tests__/cart.ts' })
    // The folder is another one than written
    expect(await find('src/WebApp/Pages/Orders.razor')).toEqual({ kind: 'file', path: `${SHOP}/${orders}`, closest: orders })
  })

  it('takes the one of several whose path goes through what is written', async () => {
    const extensions = 'src/Ordering.API/Extensions/Extensions.cs'
    for (const written of ['Ordering.API/Extensions/Extensions.cs', 'Ordering.API/Extensions.cs', './Ordering.API/Extensions.cs']) {
      expect(await find(written)).toEqual({ kind: 'file', path: `${SHOP}/${extensions}`, closest: extensions })
    }
    expect(await find('src/Extensions/Extensions.cs')).toMatchObject({ kind: 'several', name: 'Extensions.cs' })
  })

  it('leaves the choice to the person where several fit equally, with what finds them', async () => {
    expect(await find('Extensions.cs')).toEqual({ kind: 'several', name: 'Extensions.cs', query: 'Extensions.cs', path: `${SHOP}/Extensions.cs` })
    expect(await find('Ordering.API/Program.cs')).toMatchObject({ kind: 'several', query: 'Ordering.API/Program.cs' })
    // No path goes through a folder that is nowhere: the name alone finds them
    expect(await find('Basket/Program.cs')).toMatchObject({ kind: 'several', query: 'Program.cs' })
  })

  it('points where it was written when no file has the name, or the search fails', async () => {
    expect(await find('src/Gone.cs')).toEqual({ kind: 'missing', path: `${SHOP}/src/Gone.cs` })
    // Another place than the chat's folder is not looked for in it
    expect(await find('/etc/Program.cs')).toEqual({ kind: 'missing', path: '/etc/Program.cs' })
    expect(await find('src/Program.cs', async () => { throw new Error('offline') })).toEqual({ kind: 'missing', path: `${SHOP}/src/Program.cs` })
    expect(await findLinkedFile({ path: 'Program.cs', folder: null, search: searchIn(FILES) })).toEqual({ kind: 'missing', path: 'Program.cs' })
  })

  it('knows a Windows path that is written with other slashes', async () => {
    const search = async (): Promise<FileSearchResult[]> => [{ name: 'notes.md', path: 'C:\\a\\notes.md', type: 'file', relativePath: 'notes.md' }]
    expect(await findLinkedFile({ path: 'C:/a/notes.md', folder: 'C:\\b', search })).toEqual({ kind: 'file', path: 'C:\\a\\notes.md' })
  })
})
