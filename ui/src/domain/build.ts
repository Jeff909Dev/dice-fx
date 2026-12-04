/**
 * Which build the page runs in (docs/installer.md, "Qué build es"): the version, the build number
 * (CFBundleVersion, the commits up to the one built) and that commit's short hash.
 */
export type BuildId = { version: string; build: number; commit: string };

/** "1.0.0 (412) · ec85317": the header's label and the logo's tooltip. */
export const buildLabel = ({ version, build, commit }: BuildId): string => `${version} (${build}) · ${commit}`;

/**
 * The plugin's build from the WebView's initialisation data (PluginEditor.cpp sends pluginVersion,
 * pluginBuild and pluginCommit), or `fallback` when the page runs without the plugin.
 */
export function buildFrom(data: Record<string, unknown> | undefined, fallback: BuildId): BuildId {
  const first = (key: string): unknown => {
    const value = data?.[key];
    return Array.isArray(value) ? value[0] : undefined;
  };
  const [version, build, commit] = [first("pluginVersion"), first("pluginBuild"), first("pluginCommit")];
  return typeof version === "string" && typeof build === "number" && typeof commit === "string" ? { version, build, commit } : fallback;
}
