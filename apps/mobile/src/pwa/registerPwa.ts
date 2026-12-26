/**
 * Native placeholder — service worker & web manifest registration are strictly web-only.
 */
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
