import { buildSampleLibrary } from '../content/sampleDeck';
import { scrollRepository } from '../storage/repository';

/**
 * Seeds the 3 curated editorial sample decks once (and refreshes stale pre-v3
 * sample decks so Key Points / Full Text / Takeaway fields appear automatically).
 */
export async function ensureStarterLibrary(): Promise<void> {
  const prefs = await scrollRepository.getPrefs();
  if (prefs.starterSeeded) {
    const first = await scrollRepository.getDocument('doc_sample_architecture_attention');
    if (first) {
      return;
    }
    const existing = await scrollRepository.listDocuments();
    const hasLegacySample = existing.some((d) => d.id === 'doc_sample_scroll_guide');
    if (!hasLegacySample) {
      return;
    }
    await scrollRepository.softDeleteDocument('doc_sample_scroll_guide');
  }

  const existing = await scrollRepository.listDocuments();
  if (existing.length === 0 || existing.some((d) => d.id.startsWith('doc_sample_'))) {
    const decks = buildSampleLibrary();
    for (const { doc, slides } of decks) {
      await scrollRepository.upsertDocument(doc);
      await scrollRepository.replaceSlides(doc.id, slides);
    }
  }
  await scrollRepository.savePrefs({ ...prefs, starterSeeded: true });
}
