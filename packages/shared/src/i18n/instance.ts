/**
 * The instance that `setupI18n` starts, without the texts that it starts with. For code that also runs in a workspace, where nobody starts it
 * and where all texts of the app would take 30 MB for nothing: it asks `i18n.isInitialized`, and has its own English.
 */
import i18n from "i18next";

export { i18n };
