import { useCallback, useEffect, useRef, useState } from "react";
import type { ZamaSdkRuntimeStatus } from "../../adapters/zamaSdkClient";
import { persistTheme, readStoredTheme } from "../../adapters/storageAdapter";
import type { BscChainSnapshot, TabId, ThemeMode } from "../../domain/types";
import {
  ClearingSessionController,
  type ClearingWorkspaceState,
} from "../../services/clearingSession";
import {
  LiveChainCoordinator,
  createInitialSdkStatus,
  createInitialSnapshot,
} from "../../services/liveChainService";

export function useClearMeshController() {
  const [session] = useState(() => new ClearingSessionController());
  const [chain] = useState(() => new LiveChainCoordinator());

  const [activeTab, setActiveTab] = useState<TabId>("vault");
  const [theme, setTheme] = useState<ThemeMode>(() => readStoredTheme());
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [workspace, setWorkspace] = useState<ClearingWorkspaceState>(() => session.getState());
  const [chainSnapshot, setChainSnapshot] = useState<BscChainSnapshot>(() =>
    createInitialSnapshot(),
  );
  const [sdkStatus, setSdkStatus] = useState<ZamaSdkRuntimeStatus>(() =>
    createInitialSdkStatus(),
  );
  const [actionError, setActionError] = useState<string | null>(null);
  const [isProbingRpc, setIsProbingRpc] = useState(true);
  const [isBootingSdk, setIsBootingSdk] = useState(false);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));

  const rpcReqIdRef = useRef(0);
  const sdkReqIdRef = useRef(0);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    persistTheme(theme);
  }, [theme]);

  useEffect(() => {
    const reqId = ++rpcReqIdRef.current;
    void chain.refreshBscSnapshot((snap) => {
      if (reqId === rpcReqIdRef.current) {
        setChainSnapshot(snap);
        setIsProbingRpc(false);
      }
    });
    const timer = window.setInterval(() => {
      setNowSec(Math.floor(Date.now() / 1000));
    }, 15_000);
    return () => {
      window.clearInterval(timer);
      chain.dispose();
    };
  }, [chain]);

  const refreshBscRpc = useCallback(async () => {
    const reqId = ++rpcReqIdRef.current;
    setIsProbingRpc(true);
    await chain.refreshBscSnapshot((snap) => {
      if (reqId === rpcReqIdRef.current) {
        setChainSnapshot(snap);
        setIsProbingRpc(false);
      }
    });
  }, [chain]);

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "k") {
        ev.preventDefault();
        setPaletteOpen((prev) => !prev);
      } else if (ev.key === "Escape") {
        setPaletteOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => {
      window.removeEventListener("keydown", onKeyDown, { capture: true });
    };
  }, []);

  const runSessionMutation = useCallback(
    (mutator: (ctrl: ClearingSessionController) => ClearingWorkspaceState) => {
      setActionError(null);
      try {
        const next = mutator(session);
        setWorkspace(next);
        setNowSec(Math.floor(Date.now() / 1000));
      } catch (err) {
        setActionError(err instanceof Error ? err.message : "Operation rejected");
      }
    },
    [session],
  );

  const initializeZamaSdk = useCallback(
    async (requestWallet: boolean) => {
      const reqId = ++sdkReqIdRef.current;
      setIsBootingSdk(true);
      setActionError(null);
      await chain.initializeSdk(requestWallet, (status) => {
        if (reqId === sdkReqIdRef.current) {
          setSdkStatus(status);
          setIsBootingSdk(false);
          if (status.error) {
            setActionError(status.error);
          }
        }
      });
    },
    [chain],
  );

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === "light" ? "dark" : "light"));
  }, []);

  const buildCertificate = useCallback(
    () => session.buildAuditCertificate(),
    [session],
  );

  return {
    activeTab,
    setActiveTab,
    theme,
    toggleTheme,
    paletteOpen,
    setPaletteOpen,
    workspace,
    chainSnapshot,
    sdkStatus,
    nowSec,
    actionError,
    clearError: () => setActionError(null),
    isProbingRpc,
    isBootingSdk,
    refreshBscRpc,
    initializeZamaSdk,
    runSessionMutation,
    buildCertificate,
  };
}
