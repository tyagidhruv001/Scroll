export interface PwaStatus {
  supported: boolean;
  registered: boolean;
  updateAvailable: boolean;
  lastError: string | null;
}

const NATIVE_STATUS: PwaStatus = {
  supported: false,
  registered: false,
  updateAvailable: false,
  lastError: null,
};

export function ensureWebPwa(): void {
  // No-op on iOS / Android native.
}

export function shouldRegisterServiceWorker(_params: {
  isDev: boolean;
  protocol: string;
  hostname: string;
  hasServiceWorker: boolean;
}): boolean {
  return false;
}

export function getPwaStatus(): PwaStatus {
  return NATIVE_STATUS;
}

export function subscribePwaStatus(listener: (status: PwaStatus) => void): () => void {
  listener(NATIVE_STATUS);
  return () => undefined;
}

export function applyPendingPwaUpdate(): boolean {
  return false;
}
