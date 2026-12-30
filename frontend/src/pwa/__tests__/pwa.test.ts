import { describe, expect, it } from 'vitest';
import { shouldRegisterServiceWorker } from '../registerPwa.web';

describe('shouldRegisterServiceWorker', () => {
  it('allows registration in production on HTTPS and localhost origins', () => {
    expect(
      shouldRegisterServiceWorker({
        isDev: false,
        protocol: 'https:',
        hostname: 'scroll.example',
        hasServiceWorker: true,
      }),
    ).toBe(true);
    expect(
      shouldRegisterServiceWorker({
        isDev: false,
        protocol: 'http:',
        hostname: 'localhost',
        hasServiceWorker: true,
      }),
    ).toBe(true);
    expect(
      shouldRegisterServiceWorker({
        isDev: false,
        protocol: 'http:',
        hostname: '127.0.0.1',
        hasServiceWorker: true,
      }),
    ).toBe(true);
  });

  it('blocks registration in dev mode, insecure remote HTTP, or unsupported browsers', () => {
    expect(
      shouldRegisterServiceWorker({
        isDev: true,
        protocol: 'http:',
        hostname: 'localhost',
        hasServiceWorker: true,
      }),
    ).toBe(false);
    expect(
      shouldRegisterServiceWorker({
        isDev: false,
        protocol: 'http:',
        hostname: 'scroll.example',
        hasServiceWorker: true,
      }),
    ).toBe(false);
    expect(
      shouldRegisterServiceWorker({
        isDev: false,
        protocol: 'https:',
        hostname: 'scroll.example',
        hasServiceWorker: false,
      }),
    ).toBe(false);
  });
});
