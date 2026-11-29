/**
 * The web app's logger and crash reporter, one of each per page (WEB-01). The shell entry
 * (`main.tsx`) starts the crash reporter before the first render, the shell's error boundary
 * reports to it, and the workspace page hands both to the shared app's host.
 */
import { createWebCrashReporter } from './crash'
import { createWebLogger } from './logger'

export const webLogger = createWebLogger()
export const webCrashReporter = createWebCrashReporter()
