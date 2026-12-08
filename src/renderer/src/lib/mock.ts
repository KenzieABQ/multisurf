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
  selectedInstance: null as string | null,
  showSnapshots: false,
  concurrency: 48,
  downloadSource: "auto",
  patchLwjglArm64: true,
  windowWidth: null as number | null,
  windowHeight: null as number | null,
  fullscreen: false,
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

const icon = (seed: number) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" shape-rendering="crispEdges"><rect width="8" height="8" fill="hsl(${seed} 45% 30%)"/><rect x="2" y="2" width="4" height="4" fill="hsl(${seed} 70% 65%)"/></svg>`,
  )}`;

let instances: any[] = [
  {
    id: "fabulously-optimized-3f9a",
    name: "Fabulously Optimized",
    minecraft: "26.3",
    loader: "fabric",
    loaderVersion: "0.20.1",
    versionId: "fabric-loader-0.20.1-26.3",
    iconUrl: "https://cdn.modrinth.com/data/1KVo5zza/d8152911f8fd5d7e9a8c499fe89045af81fe816e_96.webp",
    modpack: { projectId: "1KVo5zza", versionId: "x", versionNumber: "9.2.0", title: "Fabulously Optimized" },
    createdAt: Date.now() / 1000 - 86400,
    lastPlayed: Date.now() / 1000 - 3600,
    gameDir: "~/Library/Application Support/Multisurf/launcher/instances/fabulously-optimized-3f9a/minecraft",
  },
];

// Real icons from Modrinth's CDN, so the design preview looks like the app.
const MOD_ICONS = [
  "https://cdn.modrinth.com/data/AANobbMI/295862f4724dc3f78df3447ad6072b2dcd3ef0c9_96.webp",
  "https://cdn.modrinth.com/data/gvQqBUqZ/bcc8686c13af0143adf4285d741256af824f70b7_96.webp",
  "https://cdn.modrinth.com/data/YL57xq9U/18d0e7f076d3d6ed5bedd472b853909aac5da202_96.webp",
  "https://cdn.modrinth.com/data/mOgUt4GM/5a20ed1450a0e1e79a1fe04e61bb4e5878bf1d20.png",
  "https://cdn.modrinth.com/data/EsAfCjCV/icon.png",
];

const contentFor: Record<string, any[]> = {
  mods: [
    ["Sodium", "0.7.3", "The fastest rendering optimization mod for Minecraft.", 120],
    ["Lithium", "0.16.2", "Improves game physics, mob AI and block ticking.", 40],
    ["Iris", "1.9.6", "A modern shaders mod compatible with OptiFine shaders.", 280],
    ["Mod Menu", "21.0.2", "Adds a mod menu to view the list of mods you have installed.", 200],
    ["AppleSkin", "3.0.10", "Food and hunger information in the HUD.", 0],
  ].map(([name, version, description, hue], i) => ({ file: `${String(name).toLowerCase()}.jar${i === 4 ? ".disabled" : ""}`, name, version, description, icon: MOD_ICONS[i] ?? icon(hue as number), enabled: i !== 4, size: 900000, modified: 0, isDir: false })),
  resourcepacks: [
    { file: "FreshAnimations_v1.11.2.zip", name: "FreshAnimations_v1.11.2", version: null, description: "Fresh Animations by FreshLX", icon: "https://cdn.modrinth.com/data/50dA9Sha/3132c10e9e3c73fde9799720fd3da5561071708c_96.webp", enabled: true, size: 4200000, modified: 0, isDir: false },
  ],
  shaderpacks: [],
  worlds: [
    { file: "New World", name: "New World", version: null, description: null, icon: icon(100), enabled: true, size: 0, modified: Date.now() / 1000 - 7200, isDir: true },
  ],
  screenshots: [],
};

const hits = (type: string) =>
  [
    ["Fabulously Optimized", "robotkoer", "Improved performance and graphics, with good defaults.", 5400000, ["fabric", "quilt"]],
    ["Simply Optimized", "JustAlittleWolf", "The best performance-enhancing mods, nothing else.", 2100000, ["fabric"]],
    ["Additive", "Bawnorton", "A cohesive set of vanilla-friendly additions and optimizations.", 900000, ["fabric"]],
  ].map(([title, author, description, downloads, cats], i) => ({
    projectId: `${type}-${i}`,
    slug: String(title).toLowerCase().replace(/ /g, "-"),
    title: type === "modpack" ? title : `${title} ${type}`,
    description,
    author,
    downloads,
    iconUrl: icon(i * 90 + 20),
    categories: cats,
    displayCategories: cats,
    versions: ["26.3"],
    projectType: type,
  }));
let timer: number | undefined;

// Discover asks the real Modrinth API when it can (it allows browsers), so pages look
// like they do in the app; offline it falls back to the made-up results above.
const camel = (v: any): any =>
  Array.isArray(v) ? v.map(camel) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k.replace(/_(\w)/g, (_, c) => c.toUpperCase()), camel(x)])) : v;
const modrinth = {
  async get(path: string, params: Record<string, string> = {}) {
    const res = await fetch(`https://api.modrinth.com/v2${path}?${new URLSearchParams(params)}`);
    if (!res.ok) throw `Modrinth answered ${res.status}`;
    return res.json();
  },
  async search({ query = "", projectType, loader, offset = 0 }: Record<string, any>) {
    const loaders = projectType === "modpack" ? ["fabric", "quilt"] : projectType === "mod" && loader ? [loader] : [];
    const facets = [[`project_type:${projectType}`], ...(loaders.length ? [loaders.map((l) => `categories:${l}`)] : [])];
    const json = await this.get("/search", { query, facets: JSON.stringify(facets), index: query.trim() ? "relevance" : "downloads", limit: "20", offset: String(offset) });
    return camel(json);
  },
  async project(id: string) {
    const [project, versions] = await Promise.all([this.get(`/project/${id}`), this.get(`/project/${id}/version`).catch(() => [])]);
    const p = camel(project);
    return { ...p, gallery: p.gallery ?? [], license: p.license ?? null, recentVersions: camel(versions).slice(0, 8) };
  },
};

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
    case "install_java": {
      for (let r = 0; r <= 10; r++) {
        await delay(150);
        emit("java-progress", { major: args.major, x64: args.x64, received: r * 4.5e6, total: 4.5e7, done: r === 10 });
      }
      return r({ path: `/java/${args.major}`, version: `${args.major}.0.1`, major: args.major, arch: args.x64 ? "x86_64" : "arm64", vendor: "Eclipse Adoptium", rosetta: !!args.x64 });
    }
    case "list_instances":
      return r(structuredClone(instances));
    case "create_instance": {
      for (const label of ["Downloading the installer", "Downloading libraries", "Setting up (3/6)"]) {
        emit("library-progress", { key: "new-instance", label, progress: null, done: false });
        await delay(400);
      }
      emit("library-progress", { key: "new-instance", label: "Done", progress: null, done: true });
      const i = { ...instances[0], id: `inst-${Date.now()}`, name: args.name, minecraft: args.minecraft, loader: args.loader, loaderVersion: args.loaderVersion, iconUrl: null, modpack: null, lastPlayed: null, versionId: args.minecraft };
      instances.push(i);
      return r(i);
    }
    case "loader_games": {
      const games = ["1.21.4", "1.21.3", "1.21.1", "1.20.6", "1.20.4", "1.20.1", "1.19.4", "1.19.2", "1.18.2", "1.16.5"];
      const list = args.loader === "neoforge" ? games.slice(0, 5) : games;
      return r([{ version: "25w14a", stable: false }, ...list.map((version) => ({ version, stable: true }))].filter((g) => args.loader !== "forge" || g.stable));
    }
    case "loader_builds": {
      await delay(200);
      const base = args.loader === "fabric" ? "0.16." : args.loader === "quilt" ? "0.27." : args.loader === "forge" ? "47.3." : "21.1.";
      return r(Array.from({ length: 12 }, (_, n) => ({ version: `${base}${20 - n}`, recommended: n === 1, beta: n === 0 })));
    }
    case "rename_instance":
      instances = instances.map((i) => (i.id === args.id ? { ...i, name: args.name } : i));
      return r(instances.find((i) => i.id === args.id));
    case "delete_instance":
      instances = instances.filter((i) => i.id !== args.id);
      return r(undefined);
    case "install_modpack": {
      const hit = hits("modpack").find((h) => h.projectId === args.projectId)!;
      for (let n = 0; n <= 50; n += 5) {
        await delay(120);
        emit("library-progress", { key: args.projectId, label: "Downloading 50 mods and files", progress: { stage: "modpack", done: n, total: 50, downloaded: n, bytes: 0, finished: false }, done: false });
      }
      emit("library-progress", { key: args.projectId, label: "Installed", progress: null, done: true });
      const i = { ...instances[0], id: `${hit.slug}-${Date.now() % 10000}`, name: String(hit.title), iconUrl: hit.iconUrl, modpack: { ...instances[0].modpack, title: String(hit.title) } };
      instances.push(i);
      return r(i);
    }
    case "modrinth_search": {
      const live = await modrinth.search(args).catch(() => null);
      if (live) return r(live);
      await delay(200);
      return r({ hits: hits(args.projectType).filter((h) => !args.query || String(h.title).toLowerCase().includes(String(args.query).toLowerCase())), totalHits: 3, offset: 0 });
    }
    case "modrinth_project":
      return r(await modrinth.project(args.id));
    case "list_content":
      return r(structuredClone(contentFor[args.kind] ?? []));
    case "set_content_enabled": {
      const item = contentFor[args.kind].find((c) => c.file === args.file)!;
      item.enabled = args.enabled;
      item.file = args.enabled ? item.file.replace(/\.disabled$/, "") : `${item.file}.disabled`;
      return r(item.file);
    }
    case "remove_content":
      contentFor[args.kind] = contentFor[args.kind].filter((c) => c.file !== args.file);
      return r(undefined);
    case "add_content":
    case "open_content_folder":
      return r(0);
    case "install_content":
      await delay(500);
      return r(["mod.jar"]);
    case "bundle_options":
      return r({ versions: ["26.3", "1.21.11", "1.18.2"], java: [["21", 141e6], ["25", 152e6], ["8-x64", 118e6]], servers: [{ id: "paper-1.21.11", kind: "paper", version: "1.21.11", javaMajor: 21, bytes: 9.8e7 }, { id: "vanilla-26.3", kind: "vanilla", version: "26.3", javaMajor: 25, bytes: 7.1e7 }] });
    case "bundle_plan": {
      const n = args.versions.length * 4300 + args.instances.length * 4400 + args.java.length * 420 + (args.servers?.length ?? 0) * 90;
      return r({ files: n, bytes: args.versions.length * 7.4e8 + args.instances.length * 8.1e8 + args.java.length * 1.5e8 + (args.servers?.length ?? 0) * 8e7, missing: 0 });
    }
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
