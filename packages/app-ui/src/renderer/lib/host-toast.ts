/**
 * The app's toasts (sonner) for a host package: the web host's notices (WEB-02) must reach the
 * same `Toaster` the shared app renders, so they import sonner through this package. The web
 * shell's own pages render sonner's `Toaster` from here too (WEB-15).
 */
export { toast, Toaster, useSonner } from 'sonner'
