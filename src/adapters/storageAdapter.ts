import type { ThemeMode } from "../domain/types";

export interface StorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const NAMESPACE = "clearmesh:v1:";
const ALLOWED_PUBLIC_PREF_KEYS = new Set([
  "theme",
  "active_cycle_scenario",
]);

class BrowserPreferenceAdapter implements StorageAdapter {
  getItem(key: string): string | null {
    if (!ALLOWED_PUBLIC_PREF_KEYS.has(key)) {
      return null;
    }
    if (typeof globalThis === "undefined" || !("localStorage" in globalThis)) {
      return null;
    }
    try {
      return (globalThis as { localStorage: Storage }).localStorage.getItem(`${NAMESPACE}${key}`);
    } catch {
      return null;
    }
  }

  setItem(key: string, value: string): void {
    if (!ALLOWED_PUBLIC_PREF_KEYS.has(key)) {
      throw new Error(`Refusing non-allowlisted storage key: ${key}`);
    }
    if (typeof globalThis === "undefined" || !("localStorage" in globalThis)) {
      return;
    }
    try {
      (globalThis as { localStorage: Storage }).localStorage.setItem(`${NAMESPACE}${key}`, value);
    } catch {
      // Ignore quota / private-mode storage restrictions cleanly
    }
  }

  removeItem(key: string): void {
    if (typeof globalThis === "undefined" || !("localStorage" in globalThis)) {
      return;
    }
    try {
      (globalThis as { localStorage: Storage }).localStorage.removeItem(`${NAMESPACE}${key}`);
    } catch {
      // Ignore storage cleanup restrictions
    }
  }
}

export const preferenceStorage: StorageAdapter = new BrowserPreferenceAdapter();

export function readStoredTheme(adapter: StorageAdapter = preferenceStorage): ThemeMode {
  const saved = adapter.getItem("theme");
  return saved === "dark" ? "dark" : "light";
}

export function persistTheme(
  theme: ThemeMode,
  adapter: StorageAdapter = preferenceStorage,
): void {
  adapter.setItem("theme", theme);
}

/**
 * Volatile RAM credential buffer with explicit byte-level zeroization.
 * Secrets NEVER cross into StorageAdapter or URL state.
 */
export class EphemeralCredentialVault {
  private transportKeyBytes: Uint8Array | null = null;
  private permitSignatureBytes: Uint8Array | null = null;
  private zeroizedCount = 0;

  provisionSessionMaterial(): {
    readonly keyLength: number;
    readonly active: boolean;
  } {
    if (this.hasActiveSessionMaterial()) {
      this.zeroize();
    }
    const keyBuf = new Uint8Array(32);
    const sigBuf = new Uint8Array(65);
    if (typeof globalThis.crypto !== "undefined" && globalThis.crypto.getRandomValues) {
      globalThis.crypto.getRandomValues(keyBuf);
      globalThis.crypto.getRandomValues(sigBuf);
    } else {
      for (let i = 0; i < keyBuf.length; i++) {
        keyBuf[i] = (i * 37 + 13) & 0xff;
      }
      for (let i = 0; i < sigBuf.length; i++) {
        sigBuf[i] = (i * 53 + 7) & 0xff;
      }
    }
    this.transportKeyBytes = keyBuf;
    this.permitSignatureBytes = sigBuf;
    return {
      keyLength: keyBuf.length,
      active: true,
    };
  }

  hasActiveSessionMaterial(): boolean {
    return this.transportKeyBytes !== null && this.permitSignatureBytes !== null;
  }

  getZeroizeCount(): number {
    return this.zeroizedCount;
  }

  zeroize(): {
    readonly bytesWiped: number;
    readonly allZeroConfirmed: boolean;
  } {
    let bytesWiped = 0;
    let allZeroConfirmed = true;
    if (this.transportKeyBytes) {
      zeroizeUint8Array(this.transportKeyBytes);
      allZeroConfirmed = allZeroConfirmed && isBufferZeroed(this.transportKeyBytes);
      bytesWiped += this.transportKeyBytes.length;
      this.transportKeyBytes = null;
    }
    if (this.permitSignatureBytes) {
      zeroizeUint8Array(this.permitSignatureBytes);
      allZeroConfirmed = allZeroConfirmed && isBufferZeroed(this.permitSignatureBytes);
      bytesWiped += this.permitSignatureBytes.length;
      this.permitSignatureBytes = null;
    }
    this.zeroizedCount++;
    return {
      bytesWiped,
      allZeroConfirmed,
    };
  }
}

export function zeroizeUint8Array(buf: Uint8Array): void {
  buf.fill(0);
}

export function isBufferZeroed(buf: Uint8Array): boolean {
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] !== 0) {
      return false;
    }
  }
  return true;
}
