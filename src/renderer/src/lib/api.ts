// Typed bridge to the Rust backend (src-tauri/src/commands.rs).
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

// The browser mock is loaded lazily so it never ends up in the app's startup path.
const mock = () => import("./mock");

export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

// ───────────── types (mirror the serde structs, camelCase) ─────────────

export type Arch = "arm64" | "x86_64" | "unknown";

export interface Settings {
  minMemoryMb: number;
  maxMemoryMb: number;
  jvmArgs: string;
  javaPath: string | null;
  gameDir: string | null;
  selectedVersion: string | null;
  /** When set, Play starts this instance. */
  selectedInstance: string | null;
  showSnapshots: boolean;
  concurrency: number;
  patchLwjglArm64: boolean;
  windowWidth: number | null;
  windowHeight: number | null;
  /** Start the game in fullscreen. */
  fullscreen: boolean;
  /** Where every download comes from: the official sites, a mirror when they fail, or mirrors first. */
  downloadSource: "auto" | "official" | "mirror";
}

export interface Profile {
  id: string;
  username: string;
  uuid: string;
  createdAt: number;
}

export interface ProfileStore {
  profiles: Profile[];
  activeId: string | null;
}

export interface UuidPreview {
  uuid: string;
  error: string | null;
}

export type VersionKind = "release" | "snapshot" | "old_beta" | "old_alpha" | string;

export interface VersionSummary {
  id: string;
  kind: VersionKind;
  releaseTime: string;
  installed: boolean;
  local: boolean;
}

export interface VersionList {
  latestRelease: string | null;
  latestSnapshot: string | null;
  versions: VersionSummary[];
  offline: boolean;
}

export interface JavaInstall {
  path: string;
  version: string;
  major: number;
  arch: Arch;
  vendor: string;
  rosetta: boolean;
}

export interface SystemInfo {
  arch: Arch;
  totalMemoryMb: number;
  dataDir: string;
  defaultGameDir: string;
  launcherVersion: string;
}

export interface Progress {
  stage: string;
  done: number;
  total: number;
  downloaded: number;
  bytes: number;
  finished: boolean;
}

export interface ConsoleLine {
  stream: "stdout" | "stderr" | "launcher";
  text: string;
}

export interface LaunchStatus {
  phase: "preparing" | "downloading" | "extracting" | "starting";
  message: string;
}

export interface RunningGame {
  pid: number;
  version: string;
  username: string;
}

export interface GameState {
  running: boolean;
  launching: boolean;
  game: RunningGame | null;
  exitCode: number | null;
}

export type Loader = "vanilla" | "fabric" | "quilt" | "forge" | "neoforge";

/** Where Discover finds things on the Play side. */
export type PlayProvider = "modrinth" | "curseforge";

export interface LoaderGame {
  version: string;
  stable: boolean;
}

export interface LoaderBuild {
  version: string;
  recommended: boolean;
  beta: boolean;
}

export interface Instance {
  id: string;
  name: string;
  minecraft: string;
  loader: Loader;
  loaderVersion: string | null;
  versionId: string;
  iconUrl: string | null;
  modpack: { projectId: string; versionId: string; versionNumber: string; title: string } | null;
  createdAt: number;
  lastPlayed: number | null;
  gameDir: string;
}

export type ContentKind = "mods" | "resourcepacks" | "shaderpacks" | "worlds" | "screenshots";

export interface ContentItem {
  file: string;
  name: string;
  version: string | null;
  description: string | null;
  icon: string | null;
  enabled: boolean;
  size: number;
  modified: number;
  isDir: boolean;
}

export type ProjectType = "modpack" | "mod" | "resourcepack" | "shader";

export interface SearchHit {
  projectId: string;
  slug: string;
  title: string;
  description: string;
  author: string;
  downloads: number;
  iconUrl: string | null;
  categories: string[];
  displayCategories: string[];
  versions: string[];
  projectType: string;
  provider?: PlayProvider;
  pageUrl?: string | null;
  /** Only downloadable from the catalog's website. */
  external?: boolean;
}

export interface ProjectDetails {
  id: string;
  slug: string;
  title: string;
  description: string;
  /** Markdown, sometimes with HTML in it. */
  body: string;
  iconUrl: string | null;
  projectType: string;
  downloads: number;
  followers: number;
  categories: string[];
  loaders: string[];
  gameVersions: string[];
  clientSide: string;
  serverSide: string;
  published: string;
  updated: string;
  license: { id: string; name: string } | null;
  sourceUrl: string | null;
  issuesUrl: string | null;
  wikiUrl: string | null;
  discordUrl: string | null;
  gallery: { url: string; featured: boolean; title: string | null }[];
  recentVersions: {
    id: string;
    name: string;
    versionNumber: string;
    gameVersions: string[];
    loaders: string[];
    datePublished: string;
    downloads: number;
    versionType: string;
  }[];
  provider?: PlayProvider;
  pageUrl?: string | null;
}

export interface SearchResult {
  hits: SearchHit[];
  totalHits: number;
  offset: number;
}

export interface LibraryProgress {
  key: string;
  label: string;
  progress: Progress | null;
  done: boolean;
}

export interface JavaProgress {
  major: number;
  x64: boolean;
  received: number;
  total: number;
  done: boolean;
}

export interface ServerKitOption {
  id: string;
  kind: string;
  version: string;
  javaMajor: number;
  bytes: number;
}

export interface BundleOptions {
  versions: string[];
  java: [string, number][];
  /** Saved server files, one per server type and version that has run on this Mac. */
  servers: ServerKitOption[];
}

export interface BundlePlan {
  files: number;
  bytes: number;
  missing: number;
}

export interface BundleInfo {
  format: number;
  createdAt: number;
  versions: string[];
  instances: string[];
  java: string[];
  servers?: string[];
}

export interface BundleProgress {
  label: string;
  done: number;
  total: number;
  finished: boolean;
}

/** "default" is the plain game folder; anything else is an instance id. */
export type Target = "default" | string;

// ───────────── commands ─────────────

function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return isTauri ? tauriInvoke<T>(cmd, args) : mock().then((m) => m.mockInvoke<T>(cmd, args));
}

export const api = {
  getSettings: () => invoke<Settings>("get_settings"),
  saveSettings: (settings: Settings) => invoke<Settings>("save_settings", { settings }),
  systemInfo: () => invoke<SystemInfo>("system_info"),
  openFolder: (which: "data" | "game") => invoke<void>("open_folder", { which }),

  listProfiles: () => invoke<ProfileStore>("list_profiles"),
  createProfile: (username: string) => invoke<ProfileStore>("create_profile", { username }),
  deleteProfile: (id: string) => invoke<ProfileStore>("delete_profile", { id }),
  setActiveProfile: (id: string) => invoke<ProfileStore>("set_active_profile", { id }),
  previewOfflineUuid: (username: string) => invoke<UuidPreview>("preview_offline_uuid", { username }),

  listVersions: (refresh = false) => invoke<VersionList>("list_versions", { refresh }),
  detectJava: (refresh = false) => invoke<JavaInstall[]>("detect_java", { refresh }),
  probeJava: (path: string) => invoke<JavaInstall>("probe_java", { path }),
  installJava: (major: number, x64 = false) => invoke<JavaInstall>("install_java", { major, x64 }),

  listInstances: () => invoke<Instance[]>("list_instances"),
  createInstance: (name: string, minecraft: string, loader: Loader, loaderVersion: string | null = null) =>
    invoke<Instance>("create_instance", { name, minecraft, loader, loaderVersion }),
  /** Minecraft versions a loader supports, newest first. */
  loaderGames: (loader: Exclude<Loader, "vanilla">) => invoke<LoaderGame[]>("loader_games", { loader }),
  /** A loader's builds for one Minecraft version, newest first. */
  loaderBuilds: (loader: Exclude<Loader, "vanilla">, minecraft: string) => invoke<LoaderBuild[]>("loader_builds", { loader, minecraft }),
  renameInstance: (id: string, name: string) => invoke<Instance>("rename_instance", { id, name }),
  deleteInstance: (id: string) => invoke<void>("delete_instance", { id }),
  installModpack: (projectId: string, versionId?: string) => invoke<Instance>("install_modpack", { projectId, versionId: versionId ?? null }),
  modrinthSearch: (query: string, projectType: ProjectType, gameVersion: string | null, loader: Loader | null, offset = 0, provider: PlayProvider = "modrinth") =>
    invoke<SearchResult>("modrinth_search", { query, projectType, gameVersion, loader, offset, provider }),
  modrinthProject: (id: string, provider: PlayProvider = "modrinth") => invoke<ProjectDetails>("modrinth_project", { id, provider }),

  listContent: (target: Target, kind: ContentKind) => invoke<ContentItem[]>("list_content", { target, kind }),
  setContentEnabled: (target: Target, kind: ContentKind, file: string, enabled: boolean) =>
    invoke<string>("set_content_enabled", { target, kind, file, enabled }),
  removeContent: (target: Target, kind: ContentKind, file: string) => invoke<void>("remove_content", { target, kind, file }),
  addContent: (target: Target, kind: ContentKind, paths: string[]) => invoke<number>("add_content", { target, kind, paths }),
  openContentFolder: (target: Target, kind?: ContentKind) => invoke<void>("open_content_folder", { target, kind: kind ?? null }),
  installContent: (target: Target, kind: ContentKind, projectId: string, provider: PlayProvider = "modrinth") =>
    invoke<string[]>("install_content", { target, kind, projectId, provider }),

  bundleOptions: () => invoke<BundleOptions>("bundle_options"),
  bundlePlan: (versions: string[], instances: string[], java: string[], servers: string[]) =>
    invoke<BundlePlan>("bundle_plan", { versions, instances, java, servers }),
  exportBundle: (dest: string, versions: string[], instances: string[], java: string[], servers: string[]) =>
    invoke<BundlePlan>("export_bundle", { dest, versions, instances, java, servers }),
  importBundle: (file: string) => invoke<BundleInfo>("import_bundle", { file }),

  gameState: () => invoke<GameState>("game_state"),
  /** `join` is a "host:port" to connect to as soon as the game opens. */
  launchGame: (versionId: string, join?: string, instance?: string) =>
    invoke<void>("launch_game", { versionId, join: join ?? null, instance: instance ?? null }),
  stopGame: () => invoke<void>("stop_game"),
};

// ───────────── events ─────────────

function on<T>(event: string, cb: (payload: T) => void): Promise<UnlistenFn> {
  return isTauri ? listen<T>(event, (e) => cb(e.payload)) : mock().then((m) => m.mockListen<T>(event, cb));
}

export const events = {
  onProgress: (cb: (p: Progress) => void) => on<Progress>("download-progress", cb),
  onConsole: (cb: (lines: ConsoleLine[]) => void) => on<ConsoleLine[]>("console", cb),
  onStatus: (cb: (s: LaunchStatus) => void) => on<LaunchStatus>("launch-status", cb),
  onGameState: (cb: (s: GameState) => void) => on<GameState>("game-state", cb),
  onLibraryProgress: (cb: (p: LibraryProgress) => void) => on<LibraryProgress>("library-progress", cb),
  onJavaProgress: (cb: (p: JavaProgress) => void) => on<JavaProgress>("java-progress", cb),
  onBundleProgress: (cb: (p: BundleProgress) => void) => on<BundleProgress>("bundle-progress", cb),
};

// ───────────── helpers ─────────────

export function kindLabel(kind: VersionKind): string {
  switch (kind) {
    case "release":
      return "Release";
    case "snapshot":
      return "Snapshot";
    case "old_beta":
      return "Beta";
    case "old_alpha":
      return "Alpha";
    default:
      return kind;
  }
}

/** A screenshot (or other image) in a game folder, served by the app. */
export function contentImageUrl(target: Target, kind: ContentKind, file: string): string {
  return `multisurf://localhost/content/${encodeURIComponent(target)}/${kind}/${encodeURIComponent(file)}`;
}

export const LOADER_LABEL: Record<Loader, string> = { vanilla: "Vanilla", fabric: "Fabric", quilt: "Quilt", forge: "Forge", neoforge: "NeoForge" };
