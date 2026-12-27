const PWA_HEAD_ATTR = 'data-scroll-pwa';

export interface PwaStatus {
  supported: boolean;
  registered: boolean;
  updateAvailable: boolean;
  lastError: string | null;
}

export interface OfflineCapabilities {
  appShellCached: boolean;
  convertedDocumentStored: boolean;
  originalPdfStored: boolean;
}

let pwaStatus: PwaStatus = {
  supported: false,
  registered: false,
  updateAvailable: false,
  lastError: null,
};
let waitingWorker: ServiceWorker | null = null;
const statusListeners = new Set<(status: PwaStatus) => void>();

function emitStatus(): void {
  const snapshot = { ...pwaStatus };
  statusListeners.forEach((fn) => fn(snapshot));
}

export function getPwaStatus(): PwaStatus {
  return { ...pwaStatus };
}

export function subscribePwaStatus(listener: (status: PwaStatus) => void): () => void {
  statusListeners.add(listener);
  listener({ ...pwaStatus });
  return () => {
    statusListeners.delete(listener);
  };
}

export function applyPendingPwaUpdate(): boolean {
  if (!waitingWorker) {
    return false;
  }
  waitingWorker.postMessage({ type: 'SKIP_WAITING' });
  return true;
}

export async function getOfflineCapabilities(params: {
  convertedDocumentStored: boolean;
  originalPdfStored: boolean;
}): Promise<OfflineCapabilities> {
  let appShellCached = false;
  if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
    try {
      const keys = await caches.keys();
      appShellCached = keys.some((k) => k.startsWith('scroll-shell-'));
    } catch {
      appShellCached = false;
    }
  }
  return {
    appShellCached,
    convertedDocumentStored: params.convertedDocumentStored,
    originalPdfStored: params.originalPdfStored,
  };
}

export function shouldRegisterServiceWorker(params: {
  isDev: boolean;
  protocol: string;
  hostname: string;
  hasServiceWorker: boolean;
}): boolean {
  if (params.isDev || !params.hasServiceWorker) {
    return false;
  }
  const host = params.hostname.toLowerCase();
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  return params.protocol === 'https:' || isLocal;
}

function ensureHeadLink(rel: string, href: string, extra?: Record<string, string>): void {
  const existing = document.querySelector(`link[rel="${rel}"][${PWA_HEAD_ATTR}="1"]`);
  if (existing) {
    return;
  }
  const link = document.createElement('link');
  link.rel = rel;
  link.href = href;
  link.setAttribute(PWA_HEAD_ATTR, '1');
  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      link.setAttribute(key, value);
    }
  }
  document.head.appendChild(link);
}

function ensureHeadMeta(name: string, content: string): void {
  if (document.querySelector(`meta[name="${name}"]`)) {
    return;
  }
  const meta = document.createElement('meta');
  meta.name = name;
  meta.content = content;
  meta.setAttribute(PWA_HEAD_ATTR, '1');
  document.head.appendChild(meta);
}

function trackRegistration(reg: ServiceWorkerRegistration): void {
  if (reg.waiting && navigator.serviceWorker.controller) {
    waitingWorker = reg.waiting;
    pwaStatus = { ...pwaStatus, updateAvailable: true };
    emitStatus();
  }
  reg.addEventListener('updatefound', () => {
    const installing = reg.installing;
    if (!installing) return;
    installing.addEventListener('statechange', () => {
      if (installing.state === 'installed' && navigator.serviceWorker.controller) {
        waitingWorker = installing;
        pwaStatus = { ...pwaStatus, updateAvailable: true };
        emitStatus();
      }
    });
  });
}

export function ensureWebPwa(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }

  ensureHeadLink('manifest', '/manifest.webmanifest');
  ensureHeadLink('icon', '/icons/icon.svg', { type: 'image/svg+xml' });
  ensureHeadLink('apple-touch-icon', '/icons/apple-touch-icon.png');
  ensureHeadMeta('apple-mobile-web-app-capable', 'yes');
  ensureHeadMeta('apple-mobile-web-app-title', 'Scroll');
  ensureHeadMeta('apple-mobile-web-app-status-bar-style', 'black');
  ensureHeadMeta('theme-color', '#000000');

  const hasSw = typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
  pwaStatus = { ...pwaStatus, supported: hasSw };

  const isDev = typeof __DEV__ !== 'undefined' && __DEV__;
  const shouldRegister = shouldRegisterServiceWorker({
    isDev,
    protocol: window.location.protocol,
    hostname: window.location.hostname,
    hasServiceWorker: hasSw,
  });

  if (!shouldRegister) {
    emitStatus();
    return;
  }

  const doRegister = () => {
    void navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        pwaStatus = { ...pwaStatus, registered: true, lastError: null };
        trackRegistration(reg);
        emitStatus();
        // Ask the controlling SW for its own stamped CACHE_NAME rather than guessing via caches.keys().pop().
        if (navigator.serviceWorker.controller) {
          const ctrl = navigator.serviceWorker.controller;
          const onMsg = (ev: MessageEvent<unknown>) => {
            const d = ev.data as { type?: string; cacheName?: string } | null;
            if (d && d.type === 'VERSION' && typeof d.cacheName === 'string') {
              navigator.serviceWorker.removeEventListener('message', onMsg);
              ctrl.postMessage({ type: 'CLIENT_VERSION', cacheName: d.cacheName });
            }
          };
          navigator.serviceWorker.addEventListener('message', onMsg);
          ctrl.postMessage({ type: 'GET_VERSION' });
        }
      })
      .catch((err: unknown) => {
        pwaStatus = {
          ...pwaStatus,
          registered: false,
          lastError: err instanceof Error ? err.message : 'Service worker registration failed.',
        };
        emitStatus();
      });
  };

  if (document.readyState === 'complete') {
    doRegister();
  } else {
    window.addEventListener('load', doRegister, { once: true });
  }
}
