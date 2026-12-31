/** Ready projects of the app store that need several systems of the catalogue at once: the page `connections/together/<project>` shows what they do together. */
export interface Together {
  /** Its id in the app store. */
  project: string
  /** The title that it has there. It is a name, so it stays as it is in every language. */
  title: string
  /** Which example its page shows. */
  example: 'visit' | 'comments' | 'project'
  /** The systems, and the actions of each that the project works with. */
  uses: ReadonlyArray<{ app: string; name: string; actions: readonly string[] }>
}

export const TOGETHER: readonly Together[] = [
  {
    project: 'prepare-visit',
    title: 'Prepare a visit',
    example: 'visit',
    uses: [
      { app: 'google-maps', name: 'Google Maps', actions: ['find-address', 'find-way', 'make-map-picture'] },
      { app: 'linkedin', name: 'LinkedIn', actions: ['read-company'] },
      { app: 'apollo', name: 'Apollo', actions: ['find-saved-companies', 'read-company', 'find-deals', 'find-saved-people', 'find-people', 'enrich-company', 'read-use'] },
    ],
  },
  {
    project: 'answer-comments',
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
    project: 'set-up-project',
    title: 'Set up a project',
    example: 'project',
    uses: [
      { app: 'asana', name: 'Asana', actions: ['make-project', 'make-task', 'add-people-to-project', 'archive-project', 'open-project-again', 'remove-people-from-project', 'delete-task', 'find-templates', 'read-template', 'find-projects', 'find-tasks', 'read-people-of-project'] },
      { app: 'trello', name: 'Trello', actions: ['make-board', 'make-label', 'make-card', 'add-people-to-board', 'close-board', 'open-board-again', 'remove-people-from-board', 'delete-card', 'delete-label', 'find-boards', 'read-board', 'find-cards'] },
    ],
  },
]

/** "Google Maps, LinkedIn and Apollo": the names of these pages go as the dates do, in British English. */
export const listOf = (language: string, names: readonly string[]): string => new Intl.ListFormat(language === 'en' ? 'en-GB' : language).format(names)

export const togetherWith = (app: string): readonly Together[] => TOGETHER.filter(({ uses }) => uses.some((one) => one.app === app))

/** Where Studio shows a ready project. It finds the organisation of the person by itself. */
export const projectAt = (studio: string, project: string): string => `${studio.replace(/\/+$/, '')}/ready-projects/${encodeURIComponent(project)}`
