/**
 * SCP-9: the steps of a repository that waits to be created, and what connecting it made. What a person does with them
 * is in the browser test (`e2e/specs/specs-new-repository.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { ORG_ID, PROJECT_ID, project, render, textOf } from '../../__tests__/fixtures'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { ConnectedCard } from '../ConnectedCard'
import { CreationSteps } from '../CreationSteps'
import type { Connected } from '../NewRepository'
import { connected, creation, gitlabCreation } from './fixtures'

const client = { call: () => new Promise(() => {}) } as unknown as SpecsClient
const steps = (of: Parameters<typeof CreationSteps>[0]['creation']) => render(createElement(CreationSteps, { creation: of, client, params: { orgId: ORG_ID, projectId: PROJECT_ID }, focus: false, onConnected: () => {}, onGone: () => {} }))
const done = (over: Partial<Connected['answer']> = {}, of = creation()) =>
  render(createElement(ConnectedCard, { org: { orgId: ORG_ID, slug: 'acme' } as never, project: project(), client, connected: { creation: of, answer: connected(over) } }))

describe('the steps', () => {
  test('GitHub: the page has everything filled in, so nothing is copied; two steps when the app sees every repository', () => {
    const html = steps(creation())
    expect(html).toContain('href="https://github.com/new?template_owner=acme&amp;template_name=service-template&amp;owner=acme&amp;name=shop-orders"')
    expect(html).toContain('rel="noopener noreferrer"')
    expect(html).not.toContain('data-values-to-type')
    expect(html).not.toContain('data-access-link')
    expect(html.match(/<li class="grid/g)?.length).toBe(2)
    expect(textOf(html)).toContain('From acme/service-template, started by Olivia Owner')
  })

  test('GitHub, chosen repositories only: a step to let Nexgile see the new one', () => {
    const html = steps(creation({ accessUrl: 'https://github.com/organizations/acme/settings/installations/7' }))
    expect(html).toContain('href="https://github.com/organizations/acme/settings/installations/7"')
    expect(html.match(/<li class="grid/g)?.length).toBe(3)
  })

  test('GitLab: the values to type each have a copy button, the group without the name', () => {
    const html = steps(gitlabCreation)
    const text = textOf(html)
    for (const value of ['Template acme/shop/base', 'Project name orders', 'Group acme/shop/apps', 'Description Orders']) expect(text).toContain(value)
    expect(html).toContain('aria-label="Copy: Project name"')
    expect(textOf(steps({ ...gitlabCreation, description: '' }))).not.toContain('Description Orders')
  })

  test('the host’s refusals are explained for the host in question', () => {
    expect(textOf(steps(creation()))).toContain('an owner of the account has to allow it')
    expect(textOf(steps(gitlabCreation))).toContain('custom project template')
  })

  test('somebody who left is not named', () => {
    expect(textOf(steps(creation({ createdBy: null })))).toContain('From acme/service-template, started ')
    expect(textOf(steps(creation({ createdBy: { id: ORG_ID, name: null } })))).not.toContain('started by')
  })
})

describe('what connecting made', () => {
  test('a protected branch, the pull request on its way and the work item', () => {
    const html = done()
    expect(textOf(html)).toContain('acme/shop-orders is connected')
    expect(html).toContain('data-branch-protection="on"')
    expect(html).toContain('data-export-state="running"')
    expect(textOf(html)).toContain('SHOP-1: Fill in what the template leaves open')
  })

  test('an unprotected branch and one the host said nothing about link to the host’s settings', () => {
    const off = done({ protected: false })
    expect(off).toContain('data-branch-protection="off"')
    expect(off).toContain('href="https://github.com/acme/shop-orders/settings/branches"')
    const unknown = done({ protected: null }, gitlabCreation)
    expect(unknown).toContain('data-branch-protection="unknown"')
    expect(unknown).toContain('href="https://gitlab.test/acme/shop/apps/orders/-/settings/repository"')
    expect(textOf(unknown)).toContain('GitLab didn’t say whether')
  })

  test('an empty repository has no branch to protect and says how to go on; no work item is no line', () => {
    const html = done({ defaultBranch: null, protected: null, workItem: null, export: { state: 'not_started', reason: 'base_branch_not_found' } })
    expect(textOf(html)).toContain('The repository is empty')
    expect(textOf(html)).toContain('Add a first commit to the repository')
    expect(html).toContain('data-export-state="failed"')
    expect(html).not.toContain('settings/branches')
    expect(textOf(html)).not.toContain('The first work item')
  })

  test('a repository that was not made from the template is said', () => {
    expect(textOf(done({ fromTemplate: false }))).toContain('GitHub says that this repository was not made from acme/service-template.')
    expect(textOf(done({ fromTemplate: null }))).not.toContain('not made from')
  })
})
