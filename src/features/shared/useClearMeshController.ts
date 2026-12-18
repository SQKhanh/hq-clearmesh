import { useCallback, useEffect, useRef, useState } from "react";
import {
  BSC_TESTNET_RPC_PRIMARY,
  CLEARMESH_CONTRACT_ADDRESS,
  isValidEvmAddress,
} from "../../adapters/clearinghouseAbi";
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
import { usePayableAndPermitActions } from "./usePayableAndPermitActions";

export function useClearMeshController() {
  const [session] = useState(() => new ClearingSessionController());
  const [chain] = useState(() => new LiveChainCoordinator());

  const [activeTab, setActiveTab] = useState<TabId>("vault");
  const [theme, setTheme] = useState<ThemeMode>(() => readStoredTheme());
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [workspace, setWorkspace] = useState<ClearingWorkspaceState>(() => session.getState());
  const [chainSnapshot, setChainSnapshot] = useState<BscChainSnapshot>(createInitialSnapshot);
  const [sdkStatus, setSdkStatus] = useState<ZamaSdkRuntimeStatus>(createInitialSdkStatus);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isProbingRpc, setIsProbingRpc] = useState(true);
  const [isBootingSdk, setIsBootingSdk] = useState(false);
  const [customContractAddr, setCustomContractAddr] = useState<`0x${string}` | null>(
    CLEARMESH_CONTRACT_ADDRESS,
  );
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));

  const rpcReqIdRef = useRef(0);
  const sdkReqIdRef = useRef(0);

  const actions = usePayableAndPermitActions({
    session,
    chain,
    chainSnapshot,
    customContractAddr,
    setWorkspace,
    setSdkStatus,
    setActionError,
    setNowSec,
  });

  const { abortEncryption, cancelPendingEncryption } = actions;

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
      abortEncryption();
      chain.dispose();
    };
  }, [abortEncryption, chain]);

  const refreshBscRpc = useCallback(
    async (overrideContract?: `0x${string}` | null) => {
      const targetAddr = overrideContract !== undefined ? overrideContract : customContractAddr;
      const reqId = ++rpcReqIdRef.current;
      setIsProbingRpc(true);
      await chain.refreshBscSnapshot(
        (snap) => {
          if (reqId === rpcReqIdRef.current) {
            setChainSnapshot(snap);
            setIsProbingRpc(false);
          }
        },
        BSC_TESTNET_RPC_PRIMARY,
        targetAddr,
      );
    },
    [chain, customContractAddr],
  );

  const probeCustomContract = useCallback(
    async (rawInput: string) => {
      cancelPendingEncryption();
      setActionError(null);
      const trimmed = rawInput.trim();
      if (!trimmed) {
        setCustomContractAddr(null);
        await refreshBscRpc(null);
        return;
      }
      if (!isValidEvmAddress(trimmed)) {
        setActionError("Invalid EVM contract address (expected 0x + 40 hex chars)");
        return;
      }
      setCustomContractAddr(trimmed);
      await refreshBscRpc(trimmed);
    },
    [cancelPendingEncryption, refreshBscRpc],
  );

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
      cancelPendingEncryption();
      setActionError(null);
      try {
        const next = mutator(session);
        setWorkspace(next);
        setNowSec(Math.floor(Date.now() / 1000));
      } catch (err) {
        setActionError(err instanceof Error ? err.message : "Operation rejected");
      }
    },
    [cancelPendingEncryption, session],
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
    isEncryptingPayable: actions.isEncryptingPayable,
    refreshBscRpc,
    probeCustomContract,
    initializeZamaSdk,
    submitPayableEncrypted: actions.submitPayableEncrypted,
    revealVaultWithDecryptMode: actions.revealVaultWithDecryptMode,
    decryptNetWithDecryptMode: actions.decryptNetWithDecryptMode,
    unlockSessionWithPermit: actions.unlockSessionWithPermit,
    runSessionMutation,
    buildCertificate,
  };
}
