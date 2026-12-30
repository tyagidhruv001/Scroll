import type { ReaderPrefs } from '@scroll/contracts';
import { scrollRepository } from './repository';

let queue: Promise<unknown> = Promise.resolve();

/**
 * Serializes partial preference writes so rapid toggles never clobber each other.
 */
export function patchReaderPrefs(patch: Partial<ReaderPrefs>): Promise<void> {
  const next = queue.then(async () => {
    const current = await scrollRepository.getPrefs();
    await scrollRepository.savePrefs({ ...current, ...patch });
  });
  queue = next.catch(() => undefined);
  return next;
}