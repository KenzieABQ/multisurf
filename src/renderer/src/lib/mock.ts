// In-browser stand-in for the Rust backend, used only when the UI runs outside
// Tauri (`npm run dev` in a regular browser) so the interface can be designed and
// tested without building the native app. It is never used inside the app.

type Listener = (payload: any) => void;
const listeners = new Map<string, Set<Listener>>();

function emit(event: string, payload: unknown) {
  listeners.get(event)?.forEach((cb) => cb(payload));
}

export function mockListen<T>(event: string, cb: (p: T) => void) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event)!.add(cb as Listener);
  return Promise.resolve(() => listeners.get(event)?.delete(cb as Listener));
}

let settings = {
  minMemoryMb: 1024,
  maxMemoryMb: 4096,
  jvmArgs:
    "-XX:+UnlockExperimentalVMOptions -XX:+UseG1GC -XX:G1NewSizePercent=20 -XX:G1ReservePercent=20 -XX:MaxGCPauseMillis=50 -XX:G1HeapRegionSize=32M",
  javaPath: null as string | null,
  gameDir: null as string | null,
  selectedVersion: "26.3" as string | null,
  showSnapshots: false,
  concurrency: 48,
  patchLwjglArm64: true,
  windowWidth: null as number | null,
  windowHeight: null as number | null,
};

let store = {
  profiles: [
    { id: "a", username: "Steve", uuid: "5627dd98-e6be-3c21-b8a8-e92344183641", createdAt: 0 },
    { id: "b", username: "Alex_Builds", uuid: "8a3c2f0e-41d2-3b7a-9e5c-0d2b7f6a1c44", createdAt: 0 },
  ],
  activeId: "a" as string | null,
};

const versions = [
  ["26.4-pre-2", "snapshot", "2026-11-25"],
  ["26.3", "release", "2026-11-04"],
  ["26.3-rc-1", "snapshot", "2026-10-28"],
  ["26.2", "release", "2026-08-12"],
  ["26.1", "release", "2026-05-06"],
  ["1.21.11", "release", "2025-12-09"],
  ["1.21.4", "release", "2024-12-03"],
  ["1.20.1", "release", "2023-06-12"],
  ["1.19.4", "release", "2023-03-14"],
  ["1.18.2", "release", "2022-02-28"],
  ["1.16.5", "release", "2021-01-15"],
  ["1.12.2", "release", "2017-09-18"],
  ["1.8.9", "release", "2015-12-09"],
  ["b1.7.3", "old_beta", "2011-07-08"],
  ["a1.2.6", "old_alpha", "2010-12-03"],
].map(([id, kind, t], i) => ({
  id,
  kind,
  releaseTime: `${t}T10:00:00+00:00`,
  installed: i === 1 || i === 9,
  local: false,
}));

const javas = [
  { path: "/Library/Java/JavaVirtualMachines/temurin-25.jdk/Contents/Home/bin/java", version: "25.0.1", major: 25, arch: "arm64", vendor: "Eclipse Adoptium", rosetta: false },
  { path: "/opt/homebrew/Cellar/openjdk@21/21.0.9/libexec/openjdk.jdk/Contents/Home/bin/java", version: "21.0.9", major: 21, arch: "arm64", vendor: "Homebrew", rosetta: false },
  { path: "/Library/Java/JavaVirtualMachines/zulu-17.jdk/Contents/Home/bin/java", version: "17.0.17", major: 17, arch: "arm64", vendor: "Azul Systems, Inc.", rosetta: false },
  { path: "/Library/Java/JavaVirtualMachines/temurin-8-x64.jdk/Contents/Home/bin/java", version: "1.8.0_472", major: 8, arch: "x86_64", vendor: "Temurin", rosetta: true },
];

let running: { pid: number; version: string; username: string } | null = null;
let timer: number | undefined;

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

function launch(versionId: string) {
  const user = store.profiles.find((p) => p.id === store.activeId);
  if (!user) throw "Create an offline profile first (Accounts tab)";
  emit("game-state", { running: false, launching: true, game: null, exitCode: null });
  emit("launch-status", { phase: "preparing", message: `Resolving ${versionId}` });
  const total = 4213;
  let done = 0;
  emit("launch-status", { phase: "downloading", message: `Verifying ${total} files` });
  return new Promise<void>((resolve) => {
    timer = window.setInterval(() => {
      done = Math.min(total, done + 173);
      emit("download-progress", { stage: "files", done, total, downloaded: Math.floor(done / 3), bytes: done * 41000, finished: done === total });
      if (done === total) {
        clearInterval(timer);
        emit("launch-status", { phase: "starting", message: `Starting Minecraft ${versionId}` });
        running = { pid: 48213, version: versionId, username: user.username };
        emit("game-state", { running: true, launching: false, game: running, exitCode: null });
        let n = 0;
        timer = window.setInterval(() => {
          n++;
          emit("console", [
            { stream: "stdout", text: `[12:00:${String(n % 60).padStart(2, "0")}] [Render thread/INFO]: Loaded ${n * 37} recipes` },
            ...(n % 5 === 0 ? [{ stream: "stderr", text: `[12:00:${String(n % 60).padStart(2, "0")}] [Render thread/WARN]: Missing sound for event: minecraft:entity.example` }] : []),
          ]);
        }, 400);
        resolve();
      }
    }, 60);
  });
}

export async function mockInvoke<T>(cmd: string, args: Record<string, any> = {}): Promise<T> {
  await delay(60);
  const r = (v: unknown) => v as T;
  switch (cmd) {
    case "get_settings":
      return r({ ...settings });
    case "save_settings":
      settings = { ...args.settings };
      return r({ ...settings });
    case "system_info":
      return r({ arch: "arm64", totalMemoryMb: 16384, dataDir: "~/Library/Application Support/SpruceLauncher", defaultGameDir: "~/Library/Application Support/SpruceLauncher/minecraft", launcherVersion: "0.1.0" });
    case "open_folder":
      return r(undefined);
    case "list_profiles":
      return r(structuredClone(store));
    case "create_profile": {
      const name = String(args.username).trim();
      if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) throw "Username must be 3–16 characters of letters, digits and _";
      if (store.profiles.some((p) => p.username.toLowerCase() === name.toLowerCase())) throw `A profile named "${name}" already exists`;
      const id = Math.random().toString(16).slice(2);
      store.profiles.push({ id, username: name, uuid: "00000000-0000-3000-8000-" + id.padEnd(12, "0").slice(0, 12), createdAt: Date.now() / 1000 });
      store.activeId ??= id;
      return r(structuredClone(store));
    }
    case "delete_profile":
      store.profiles = store.profiles.filter((p) => p.id !== args.id);
      if (store.activeId === args.id) store.activeId = store.profiles[0]?.id ?? null;
      return r(structuredClone(store));
    case "set_active_profile":
      store.activeId = args.id;
      return r(structuredClone(store));
    case "preview_offline_uuid": {
      const name = String(args.username).trim();
      const ok = /^[A-Za-z0-9_]{3,16}$/.test(name);
      return r({ uuid: "b50ad385-829d-3141-a216-7e7d7539ba7f", error: ok ? null : "Username must be 3–16 characters long" });
    }
    case "list_versions":
      return r({ latestRelease: "26.3", latestSnapshot: "26.4-pre-2", versions, offline: false });
    case "detect_java":
      await delay(400);
      return r(javas);
    case "probe_java":
      return r(javas[0]);
    case "game_state":
      return r({ running: !!running, launching: false, game: running, exitCode: null });
    case "launch_game":
      return r(await launch(args.versionId));
    case "stop_game":
      clearInterval(timer);
      running = null;
      emit("console", [{ stream: "launcher", text: "Minecraft exited with code 143" }]);
      emit("game-state", { running: false, launching: false, game: null, exitCode: 143 });
      return r(undefined);
    default:
      throw `mock: unknown command ${cmd}`;
  }
}
