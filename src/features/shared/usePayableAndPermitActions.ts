import { useCallback, useRef, useState } from "react";
import type { ZamaSdkRuntimeStatus } from "../../adapters/zamaSdkClient";
import type { BscChainSnapshot } from "../../domain/types";
import type { ClearingSessionController, ClearingWorkspaceState } from "../../services/clearingSession";
import type { LiveChainCoordinator } from "../../services/liveChainService";

interface UsePayableAndPermitParams {
  readonly session: ClearingSessionController;
  readonly chain: LiveChainCoordinator;
  readonly chainSnapshot: BscChainSnapshot;
  readonly customContractAddr: `0x${string}` | null;
  readonly setWorkspace: (next: ClearingWorkspaceState) => void;
  readonly setSdkStatus: (status: ZamaSdkRuntimeStatus) => void;
  readonly setActionError: (msg: string | null) => void;
  readonly setNowSec: (nowSec: number) => void;
}

export function usePayableAndPermitActions({
  session,
  chain,
  chainSnapshot,
  customContractAddr,
  setWorkspace,
  setSdkStatus,
  setActionError,
  setNowSec,
}: UsePayableAndPermitParams) {
  const [isEncryptingPayable, setIsEncryptingPayable] = useState(false);
  const encryptReqIdRef = useRef(0);
  const encryptAbortRef = useRef<AbortController | null>(null);

  const cancelPendingEncryption = useCallback(() => {
    encryptAbortRef.current?.abort();
    encryptAbortRef.current = null;
    encryptReqIdRef.current++;
    setIsEncryptingPayable(false);
  }, []);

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
    [
      chain,
      chainSnapshot.cUsdcMock.address,
      customContractAddr,
      session,
      setActionError,
      setNowSec,
      setSdkStatus,
      setWorkspace,
    ],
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
        setNowSec(Math.floor(Date.now() / 1000));
      } catch (err) {
        setActionError(err instanceof Error ? err.message : errMsg);
      }
    },
    [
      cancelPendingEncryption,
      chain,
      chainSnapshot.cUsdcMock.address,
      customContractAddr,
      session,
      setActionError,
      setNowSec,
      setWorkspace,
    ],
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

  const unlockSessionWithPermit = useCallback(
    () =>
      runWalletPermitMutation(
        (s, signed) => s.unlockDeskSessionPermit(signed),
        "Single-permit session unlock failed",
      ),
    [runWalletPermitMutation],
  );

  const abortEncryption = useCallback(() => {
    encryptAbortRef.current?.abort();
  }, []);

  return {
    isEncryptingPayable,
    cancelPendingEncryption,
    abortEncryption,
    submitPayableEncrypted,
    revealVaultWithDecryptMode,
    decryptNetWithDecryptMode,
    unlockSessionWithPermit,
  };
}
