import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  api,
  events,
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

export type View = "play" | "versions" | "accounts" | "settings" | "console";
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

    const subs = [
      events.onProgress(setProgress),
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

  // ── launching ──
  const launch = useCallback(
    async (versionId: string, join?: string) => {
      setProgress(null);
      setStatus({ phase: "preparing", message: `Resolving ${versionId}` });
      const title = join ? `Launching ${versionId} → ${join}` : `Launching ${versionId}`;
      setLines((prev) => prev.concat({ id: lineId.current++, stream: "launcher", text: `──────── ${title} ────────` }));
      try {
        await api.launchGame(versionId, join);
        // Installed state may have changed.
        api.listVersions().then(setVersions).catch(() => {});
      } catch (e) {
        report(e);
        setStatus(null);
      }
    },
    [report],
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
    stop,
    report,
  };
}

export type Launcher = ReturnType<typeof useLauncher>;
