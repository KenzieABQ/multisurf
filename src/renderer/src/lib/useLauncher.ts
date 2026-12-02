import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  api,
  events,
  type Instance,
  type JavaProgress,
  type LibraryProgress,
  type ConsoleLine,
  type GameState,
  type JavaInstall,
  type LaunchStatus,
  type Profile,
  type ProfileStore,
  type Progress,
  type Settings,
  type SystemInfo,
  type VersionList,
} from "./api";
import { errorMessage } from "./utils";

export type View = "play" | "library" | "discover" | "versions" | "files" | "console" | "accounts";
export type LogLine = ConsoleLine & { id: number };

const MAX_LINES = 5000;

/** All launcher state + actions, shared by every view. */
export function useLauncher() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [store, setStore] = useState<ProfileStore>({ profiles: [], activeId: null });
  const [versions, setVersions] = useState<VersionList | null>(null);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [javas, setJavas] = useState<JavaInstall[] | null>(null);
  const [javaScanning, setJavaScanning] = useState(false);
  const [system, setSystem] = useState<SystemInfo | null>(null);
  const [game, setGame] = useState<GameState>({ running: false, launching: false, game: null, exitCode: null });
  const [progress, setProgress] = useState<Progress | null>(null);
  const [status, setStatus] = useState<LaunchStatus | null>(null);
  const [lines, setLines] = useState<LogLine[]>([]);
  const [instances, setInstances] = useState<Instance[] | null>(null);
  /** Java downloads in progress, keyed "25" or "8-x64". */
  const [javaJobs, setJavaJobs] = useState<Record<string, JavaProgress>>({});
  /** Modpack installs in progress, keyed by Modrinth project id. */
  const [libraryJobs, setLibraryJobs] = useState<Record<string, LibraryProgress>>({});

  const lineId = useRef(0);
  const saveTimer = useRef<number | undefined>(undefined);

  const report = useCallback((e: unknown) => void toast.error(errorMessage(e)), []);

  // ── initial load + event subscriptions ──
  useEffect(() => {
    api.getSettings().then(setSettings).catch(report);
    api.listProfiles().then(setStore).catch(report);
    api.systemInfo().then(setSystem).catch(report);
    api.gameState().then(setGame).catch(report);

    setVersionsLoading(true);
    api.listVersions().then(setVersions).catch(report).finally(() => setVersionsLoading(false));

    setJavaScanning(true);
    api.detectJava().then(setJavas).catch(report).finally(() => setJavaScanning(false));
    api.listInstances().then(setInstances).catch(report);

    const subs = [
      events.onProgress(setProgress),
      events.onJavaProgress((p) =>
        setJavaJobs((jobs) => {
          const key = p.x64 ? `${p.major}-x64` : String(p.major);
          const next = { ...jobs };
          if (p.done) delete next[key];
          else next[key] = p;
          return next;
        }),
      ),
      events.onLibraryProgress((p) =>
        setLibraryJobs((jobs) => {
          const next = { ...jobs };
          if (p.done) delete next[p.key];
          else next[p.key] = p;
          return next;
        }),
      ),
      events.onStatus(setStatus),
      events.onGameState((s) => {
        setGame(s);
        if (!s.launching) setStatus(null);
      }),
      events.onConsole((batch) => {
        setLines((prev) => {
          const next = prev.concat(batch.map((l) => ({ ...l, id: lineId.current++ })));
          return next.length > MAX_LINES ? next.slice(next.length - MAX_LINES) : next;
        });
      }),
    ];
    return () => subs.forEach((p) => p.then((un) => un()));
  }, [report]);

  // ── settings: optimistic update, debounced persist ──
  const updateSettings = useCallback(
    (patch: Partial<Settings>) => {
      setSettings((cur) => {
        if (!cur) return cur;
        const next = { ...cur, ...patch };
        window.clearTimeout(saveTimer.current);
        saveTimer.current = window.setTimeout(() => {
          api.saveSettings(next).catch(report);
        }, 300);
        return next;
      });
    },
    [report],
  );

  const refreshVersions = useCallback(() => {
    setVersionsLoading(true);
    api.listVersions(true).then(setVersions).catch(report).finally(() => setVersionsLoading(false));
  }, [report]);

  const refreshInstances = useCallback(() => api.listInstances().then(setInstances).catch(report), [report]);

  /** Download Temurin Java for the game (x64: the Intel build, for Minecraft 1.12.2 and older). */
  const installJava = useCallback(
    async (major: number, x64 = false) => {
      const key = x64 ? `${major}-x64` : String(major);
      setJavaJobs((jobs) => ({ ...jobs, [key]: { major, x64, received: 0, total: 0, done: false } }));
      try {
        const j = await api.installJava(major, x64);
        toast(`Java ${j.version} is ready`);
        setJavas(await api.detectJava(true));
      } catch (e) {
        report(e);
      } finally {
        setJavaJobs((jobs) => {
          const next = { ...jobs };
          delete next[key];
          return next;
        });
      }
    },
    [report],
  );

  /** Install a Modrinth modpack as a new instance, and select it. */
  const installModpack = useCallback(
    async (projectId: string, title: string) => {
      setLibraryJobs((jobs) => ({ ...jobs, [projectId]: { key: projectId, label: `Installing ${title}`, progress: null, done: false } }));
      try {
        const instance = await api.installModpack(projectId);
        await api.listInstances().then(setInstances);
        toast(`${instance.name} is installed`);
        return instance;
      } catch (e) {
        report(e);
        return null;
      } finally {
        setLibraryJobs((jobs) => {
          const next = { ...jobs };
          delete next[projectId];
          return next;
        });
      }
    },
    [report],
  );

  const rescanJava = useCallback(() => {
    setJavaScanning(true);
    api.detectJava(true).then(setJavas).catch(report).finally(() => setJavaScanning(false));
  }, [report]);

  // ── profiles ──
  const createProfile = useCallback(async (username: string) => {
    setStore(await api.createProfile(username));
  }, []);
  const deleteProfile = useCallback((id: string) => api.deleteProfile(id).then(setStore).catch(report), [report]);
  const selectProfile = useCallback((id: string) => api.setActiveProfile(id).then(setStore).catch(report), [report]);

  const activeProfile: Profile | null = useMemo(
    () => store.profiles.find((p) => p.id === store.activeId) ?? null,
    [store],
  );

  const selectedVersion = settings?.selectedVersion ?? versions?.latestRelease ?? null;
  const selectedInstance: Instance | null = useMemo(
    () => (settings?.selectedInstance ? (instances?.find((i) => i.id === settings.selectedInstance) ?? null) : null),
    [settings?.selectedInstance, instances],
  );

  // ── launching ──
  const launch = useCallback(
    async (versionId: string, join?: string, instanceId?: string) => {
      setProgress(null);
      setStatus({ phase: "preparing", message: `Resolving ${versionId}` });
      const title = join ? `Launching ${versionId} → ${join}` : instanceId ? `Launching instance ${instanceId}` : `Launching ${versionId}`;
      setLines((prev) => prev.concat({ id: lineId.current++, stream: "launcher", text: `──────── ${title} ────────` }));
      try {
        await api.launchGame(versionId, join, instanceId);
        // Installed state may have changed.
        api.listVersions().then(setVersions).catch(() => {});
      } catch (e) {
        report(e);
        setStatus(null);
      }
    },
    [report],
  );

  /** Play what's selected: an instance, or a plain Minecraft version. */
  const play = useCallback(() => {
    if (selectedInstance) return launch(selectedInstance.versionId, undefined, selectedInstance.id);
    if (selectedVersion) return launch(selectedVersion);
  }, [selectedInstance, selectedVersion, launch]);

  /** Choose what Play starts. */
  const select = useCallback(
    (choice: { instance: string } | { version: string }) =>
      "instance" in choice ? updateSettings({ selectedInstance: choice.instance }) : updateSettings({ selectedVersion: choice.version, selectedInstance: null }),
    [updateSettings],
  );

  const stop = useCallback(() => api.stopGame().catch(report), [report]);
  const clearConsole = useCallback(() => setLines([]), []);

  return {
    settings,
    updateSettings,
    store,
    activeProfile,
    createProfile,
    deleteProfile,
    selectProfile,
    versions,
    versionsLoading,
    refreshVersions,
    selectedVersion,
    javas,
    javaScanning,
    rescanJava,
    system,
    game,
    progress,
    status,
    lines,
    clearConsole,
    launch,
    play,
    select,
    stop,
    instances,
    selectedInstance,
    refreshInstances,
    javaJobs,
    installJava,
    libraryJobs,
    installModpack,
    report,
  };
}

export type Launcher = ReturnType<typeof useLauncher>;
