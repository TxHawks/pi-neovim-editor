import { type ExtensionContext, SettingsManager } from "@earendil-works/pi-coding-agent";

/** Key owned by this extension in Pi's global and project `settings.json`. */
const SETTINGS_KEY = "neovimEditor";

export interface NeovimEditorSettings {
  /** Fewest prompt rows to show, regardless of content. */
  minHeight: number;
}

export const DEFAULT_SETTINGS: Readonly<NeovimEditorSettings> = { minHeight: 1 };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extensionSettings(settings: unknown): Record<string, unknown> {
  const value = isObject(settings) ? settings[SETTINGS_KEY] : undefined;
  return isObject(value) ? value : {};
}

/** Merge both scopes, with project values taking precedence, and validate the result. */
export function resolveSettings(
  globalSettings: unknown,
  projectSettings: unknown,
  warn: (message: string) => void,
): NeovimEditorSettings {
  const { minHeight = DEFAULT_SETTINGS.minHeight } = {
    ...extensionSettings(globalSettings),
    ...extensionSettings(projectSettings),
  };
  if (typeof minHeight === "number" && Number.isSafeInteger(minHeight) && minHeight >= 1) return { minHeight };

  warn(
    `Ignoring ${SETTINGS_KEY}.minHeight: expected a whole number of at least 1, got ${JSON.stringify(minHeight)}. ` +
      `Using ${DEFAULT_SETTINGS.minHeight}.`,
  );
  return { ...DEFAULT_SETTINGS };
}

export function loadSettings(
  ctx: Pick<ExtensionContext, "cwd" | "isProjectTrusted">,
  warn: (message: string) => void,
): NeovimEditorSettings {
  // `pi.getSettings()` only exists in newer Pi releases; SettingsManager reads
  // the same files everywhere and skips project settings until they are trusted.
  const manager = SettingsManager.create(ctx.cwd, undefined, { projectTrusted: ctx.isProjectTrusted() });
  return resolveSettings(manager.getGlobalSettings(), manager.getProjectSettings(), warn);
}
