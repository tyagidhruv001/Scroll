const PWA_HEAD_ATTR = 'data-scroll-pwa';

/**
 * Pure guard deciding whether `/sw.js` should be registered.
 * Skips dev servers (so Fast Refresh never serves stale bundles) and insecure non-local origins.
 */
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

/**
 * Injects monochrome PWA manifest/icon metadata on Web and registers `/sw.js`
 * strictly in production builds on secure origins (or localhost).
 */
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

  const isDev = typeof __DEV__ !== 'undefined' && __DEV__;
  const shouldRegister = shouldRegisterServiceWorker({
    isDev,
    protocol: window.location.protocol,
    hostname: window.location.hostname,
    hasServiceWorker: typeof navigator !== 'undefined' && 'serviceWorker' in navigator,
  });

  if (!shouldRegister) {
    return;
  }

  const doRegister = () => {
    void navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .catch(() => undefined);
  };

  if (document.readyState === 'complete') {
    doRegister();
  } else {
    window.addEventListener('load', doRegister, { once: true });
  }
}
