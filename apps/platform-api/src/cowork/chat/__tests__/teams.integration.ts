/** What holds for every chat program holds for Microsoft Teams (DOR-6): the common tests, with an app that comes in from our own file. */
import { chatProgramSuite } from '../../../../test/helpers/chat-program-suite.ts'
import { teamsChat } from '../../../../test/helpers/teams-chat.ts'

chatProgramSuite('teams', (now) => teamsChat(now))
