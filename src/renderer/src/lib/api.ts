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
  showSnapshots: boolean;
  concurrency: number;
  patchLwjglArm64: boolean;
  windowWidth: number | null;
  windowHeight: number | null;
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

  gameState: () => invoke<GameState>("game_state"),
  /** `join` is a "host:port" to connect to as soon as the game opens. */
  launchGame: (versionId: string, join?: string) => invoke<void>("launch_game", { versionId, join: join ?? null }),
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
