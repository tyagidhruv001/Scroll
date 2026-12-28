import { Hono } from 'hono';
import type { HealthResponse } from '@scroll/contracts';

/**
 * Worker bindings. Stage 2 will add DATABASE_URL (HTTP serverless driver per
 * Better Auth Cloudflare guidance — do not hold a module-scope pg Pool).
 */
export interface Env {
  DATABASE_URL?: string;
  BETTER_AUTH_SECRET?: string;
  BETTER_AUTH_URL?: string;
}

export const app = new Hono<{ Bindings: Env }>();

app.get('/health', (c) => {
  const payload: HealthResponse = {
    ok: true,
    service: 'scroll-api',
    stage: 't0-scaffold',
  };
  return c.json(payload);
});

export default app;
