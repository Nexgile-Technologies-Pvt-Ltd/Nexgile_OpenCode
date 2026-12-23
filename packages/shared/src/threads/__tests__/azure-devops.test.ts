/** RPO-3.3 (#972): a repository of Azure DevOps by its addresses, and the names it takes. */
import { describe, expect, it } from 'bun:test'
import { azureAddressOf, azureWebUrl, isAzureFullName } from '../azure-devops.ts'

describe('names', () => {
  it('three of them, with spaces, letters of any script and signs; no slash, no control character, no dots alone', () => {
    for (const name of ['contoso/Shop/web', 'contoso/Rückgaben & Zahlung/Web Shop', 'contoso/注文/50% #1', 'contoso/_git/x', `contoso/${'p'.repeat(100)}/r`]) expect({ name, is: isAzureFullName(name) }).toEqual({ name, is: true })
    for (const name of ['', 'contoso', 'contoso/Shop', 'a/b/c/d', 'a//c', 'a/../c', 'a/./c', 'a/b\\c/d', 'a/b\n/c', 'a/\u0000/c', `a/${'p'.repeat(101)}/c`]) expect({ name, is: isAzureFullName(name) }).toEqual({ name, is: false })
  })
})

describe('azureAddressOf', () => {
  it('a repository, the short address of one named like its project, and a pull request', () => {
    expect(azureAddressOf('contoso/Order shop/_git/web')).toEqual({ organisation: 'contoso', project: 'Order shop', repository: 'web', fullName: 'contoso/Order shop/web', pullRequest: null })
    expect(azureAddressOf('/contoso/_git/web/')).toMatchObject({ fullName: 'contoso/web/web', pullRequest: null })
    expect(azureAddressOf('contoso/Order shop/_GIT/web/pullRequest/12')).toMatchObject({ fullName: 'contoso/Order shop/web', pullRequest: 12 })
  })

  it('no other page, and nothing with a path that could mean another one', () => {
    for (const path of ['', 'contoso', 'contoso/shop', 'contoso/shop/_git', 'contoso/shop/_git/', '_git/web', 'a/b/c/_git/web', 'contoso/shop/_git/web/commit/1', 'contoso/shop/_git/web/pullrequest', 'contoso/shop/_git/web/pullrequest/0', 'contoso/shop/_git/web/pullrequest/1x', 'contoso/shop/_git/web/pullrequest/12/files', 'contoso/../_git/web', 'contoso/shop/_git/..', 'contoso//_git/web', 'contoso/shop/_apis/git']) expect({ path, at: azureAddressOf(path) }).toEqual({ path, at: null })
  })

  it('the address of a page is written as Azure DevOps writes it, and read back', () => {
    const url = azureWebUrl('https://dev.azure.com/contoso', { project: 'Rückgaben & Zahlung', repository: '50% #1' })
    expect(url).toBe('https://dev.azure.com/contoso/R%C3%BCckgaben%20%26%20Zahlung/_git/50%25%20%231')
    expect(azureAddressOf(decodeURIComponent(new URL(url).pathname))?.fullName).toBe('contoso/Rückgaben & Zahlung/50% #1')
  })
})
