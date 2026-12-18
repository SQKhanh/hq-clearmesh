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
  const [isEncryptingPayable, setIsEncryptingPayable] = useState(false);
  const [customContractAddr, setCustomContractAddr] = useState<`0x${string}` | null>(
    CLEARMESH_CONTRACT_ADDRESS,
  );
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));

  const rpcReqIdRef = useRef(0);
  const sdkReqIdRef = useRef(0);
  const encryptReqIdRef = useRef(0);
  const encryptAbortRef = useRef<AbortController | null>(null);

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
      encryptAbortRef.current?.abort();
      chain.dispose();
    };
  }, [chain]);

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

  const cancelPendingEncryption = useCallback(() => {
    encryptAbortRef.current?.abort();
    encryptAbortRef.current = null;
    encryptReqIdRef.current++;
    setIsEncryptingPayable(false);
  }, []);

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

  const submitPayableEncrypted = useCallback(
    async (creditorId: string, amount6: bigint) => {
      setActionError(null);
      const curState = session.getState();
      if (curState.cycleStatus !== "OPEN") {
        setActionError("WrongCycleState: Cycle must be OPEN to submit payables");
        return;
      }
      const debtor = curState.desks.find((d) => d.id === curState.activeDeskId);
      const creditor = curState.desks.find((d) => d.id === creditorId);
      if (!debtor || !creditor || debtor.id === creditor.id) {
        setActionError("Invalid debtor or creditor desk");
        return;
      }
      if (amount6 <= 0n) {
        setActionError("Encrypted payable amount must be > 0");
        return;
      }

      encryptAbortRef.current?.abort();
      const controller = new AbortController();
      encryptAbortRef.current = controller;
      const reqId = ++encryptReqIdRef.current;
      setIsEncryptingPayable(true);

      try {
        const proofTarget = customContractAddr ?? chainSnapshot.cUsdcMock.address;
        const artifact = await chain.encryptPayableViaSdk({
          cycleId: curState.cycleId,
          edgeIndex: curState.rawEdges.length,
          creditorAddress: creditor.address,
          userAddress: debtor.address,
          amount6,
          contractAddress: proofTarget,
          onSdkStatus: (status) => {
            setSdkStatus(status);
          },
          signal: controller.signal,
        });
        const latest = session.getState();
        if (
          reqId !== encryptReqIdRef.current ||
          controller.signal.aborted ||
          latest.cycleId !== curState.cycleId ||
          latest.activeDeskId !== curState.activeDeskId ||
          latest.cycleStatus !== "OPEN"
        ) {
          return;
        }
        const next = session.submitPayable(creditorId, amount6, artifact);
        setWorkspace(next);
        setNowSec(Math.floor(Date.now() / 1000));
      } catch (err) {
        if (reqId === encryptReqIdRef.current && !controller.signal.aborted) {
          setActionError(err instanceof Error ? err.message : "Payable encryption failed");
        }
      } finally {
        if (reqId === encryptReqIdRef.current) {
          setIsEncryptingPayable(false);
        }
      }
    },
    [chain, chainSnapshot.cUsdcMock.address, customContractAddr, session],
  );

  const runWalletPermitMutation = useCallback(
    async (
      apply: (ctrl: ClearingSessionController, walletSigned: boolean) => ClearingWorkspaceState,
      errMsg: string,
    ) => {
      cancelPendingEncryption();
      setActionError(null);
      try {
        const target = customContractAddr ?? chainSnapshot.cUsdcMock.address;
        const walletSigned = await chain.requestWalletEip712Permit(target);
        setWorkspace(apply(session, walletSigned));
      } catch (err) {
        setActionError(err instanceof Error ? err.message : errMsg);
      }
    },
    [cancelPendingEncryption, chain, chainSnapshot.cUsdcMock.address, customContractAddr, session],
  );

  const revealVaultWithDecryptMode = useCallback(
    () => runWalletPermitMutation((s, signed) => s.revealVaultBalance(signed), "Decrypt failed"),
    [runWalletPermitMutation],
  );

  const decryptNetWithDecryptMode = useCallback(
    () =>
      runWalletPermitMutation(
        (s, signed) => s.decryptActiveDeskNetPosition(signed),
        "Net position decrypt failed",
      ),
    [runWalletPermitMutation],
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
    isEncryptingPayable,
    refreshBscRpc,
    probeCustomContract,
    initializeZamaSdk,
    submitPayableEncrypted,
    revealVaultWithDecryptMode,
    decryptNetWithDecryptMode,
    runSessionMutation,
    buildCertificate,
  };
}
