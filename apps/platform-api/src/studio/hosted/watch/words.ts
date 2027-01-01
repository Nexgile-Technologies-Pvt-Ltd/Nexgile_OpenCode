/** The causes of a break as the page of the state says them, so that somebody can search for these words. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { STUDIO_HOSTED_CAUSES, type StudioHostedCause } from '@nexgile/platform-client'
import { i18n } from '@nexgile/shared/i18n'

export const causesWith = (find: string): StudioHostedCause[] => STUDIO_HOSTED_CAUSES.filter((cause) => lookedFor(i18n.t(`studio.hosted.cause.${cause}`, { lng: 'en' })).includes(lookedFor(find)))
