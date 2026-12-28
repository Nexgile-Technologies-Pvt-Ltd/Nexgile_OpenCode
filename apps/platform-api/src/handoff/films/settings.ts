/** What a project says about the videos of its runs (CWK-5): `spec_projects.settings.runVideos`, changed on the project's settings route. */
import { RunVideoSettings, RUN_VIDEO_SETTING_DEFAULTS } from '@nexgile/platform-client'

/** The settings of `spec_projects.settings`, a missing or malformed value taking its default. */
export function runVideoSettingsOf(settings: unknown): RunVideoSettings {
  const said = (settings as { runVideos?: Record<string, unknown> } | null | undefined)?.runVideos
  const { days, pictureInPullRequest } = RunVideoSettings.shape
  return {
    days: days.safeParse(said?.days).data ?? RUN_VIDEO_SETTING_DEFAULTS.days,
    pictureInPullRequest: pictureInPullRequest.safeParse(said?.pictureInPullRequest).data ?? RUN_VIDEO_SETTING_DEFAULTS.pictureInPullRequest,
  }
}
