/** Several systems of the catalogue on one page, `connections/together/<id>`: what they do together in a ready project of the app store, or what each of them does. */
export interface Together {
  /** For a ready project, its id in the app store. */
  id: string
  /** The title that the ready project has there. It is a name, so it stays as it is in every language. Null: no project works with all of them. */
  title: string | null
  /** Which example its page shows. */
  example: 'visit' | 'comments' | 'project' | 'contents'
  /** The systems, and the actions of each that the project works with. */
  uses: ReadonlyArray<{ app: string; name: string; actions: readonly string[] }>
}

export const TOGETHER: readonly Together[] = [
  {
    id: 'prepare-visit',
    title: 'Prepare a visit',
    example: 'visit',
    uses: [
      { app: 'google-maps', name: 'Google Maps', actions: ['find-address', 'find-way', 'make-map-picture'] },
      { app: 'linkedin', name: 'LinkedIn', actions: ['read-company'] },
      { app: 'apollo', name: 'Apollo', actions: ['find-saved-companies', 'read-company', 'find-deals', 'find-saved-people', 'find-people', 'enrich-company', 'read-use'] },
    ],
  },
  {
    id: 'answer-comments',
    title: 'Answer mentions and comments',
    example: 'comments',
    uses: [
      { app: 'x', name: 'X', actions: ['read-mentions', 'read-posts-of', 'write-post'] },
      { app: 'youtube', name: 'YouTube', actions: ['read-comments', 'answer-comment'] },
      { app: 'instagram', name: 'Instagram', actions: ['read-comments', 'answer-comment', 'read-messages'] },
      { app: 'instantly', name: 'Instantly', actions: ['find-campaigns'] },
    ],
  },
  {
    id: 'set-up-project',
    title: 'Set up a project',
    example: 'project',
    uses: [
      { app: 'asana', name: 'Asana', actions: ['make-project', 'make-task', 'add-people-to-project', 'archive-project', 'open-project-again', 'remove-people-from-project', 'delete-task', 'find-templates', 'read-template', 'find-projects', 'find-tasks', 'read-people-of-project'] },
      { app: 'trello', name: 'Trello', actions: ['make-board', 'make-label', 'make-card', 'add-people-to-board', 'close-board', 'open-board-again', 'remove-people-from-board', 'delete-card', 'delete-label', 'find-boards', 'read-board', 'find-cards'] },
    ],
  },
  {
    id: 'contents',
    title: null,
    example: 'contents',
    uses: [
      { app: 'n8n', name: 'n8n', actions: ['start-workflow', 'read-run', 'list-runs', 'turn-on', 'turn-off'] },
      { app: 'contentful', name: 'Contentful', actions: ['find-entries', 'change-entry', 'publish-entry', 'take-back-entry', 'put-asset'] },
      { app: 'algolia', name: 'Algolia', actions: ['find', 'read-record', 'add-records', 'change-records', 'delete-records'] },
      { app: 'arxiv', name: 'arXiv', actions: ['find-papers', 'newest-papers', 'read-paper'] },
      { app: 'hacker-news', name: 'Hacker News', actions: ['top-stories', 'find-stories', 'read-story'] },
    ],
  },
]

/** "Google Maps, LinkedIn and Apollo": the names of these pages go as the dates do, in British English. */
export const listOf = (language: string, names: readonly string[]): string => new Intl.ListFormat(language === 'en' ? 'en-GB' : language).format(names)

export const togetherWith = (app: string): readonly Together[] => TOGETHER.filter(({ uses }) => uses.some((one) => one.app === app))

/** Where Studio shows a ready project. It finds the organisation of the person by itself. */
export const projectAt = (studio: string, project: string): string => `${studio.replace(/\/+$/, '')}/ready-projects/${encodeURIComponent(project)}`
