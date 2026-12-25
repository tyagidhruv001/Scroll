import { describe, expect, it } from 'vitest';
import { HealthResponseSchema } from '@scroll/contracts';
import { app } from '../index';

describe('@scroll/api', () => {
  it('returns valid health payload', async () => {
    const res = await app.request('/health');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(HealthResponseSchema.parse(body)).toEqual({
      ok: true,
      service: 'scroll-api',
      stage: 't0-scaffold',
    });
  });
});
