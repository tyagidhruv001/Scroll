import React, { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import {
  searchSlides,
  splitHighlightSegments,
  type SearchResultItem,
} from '../search/searchSlides';
import type { FeedSlideItem } from '../storage/types';
import { Icon } from './Icon';

interface SearchSheetProps {
  visible: boolean;
  items: readonly FeedSlideItem[];
  notesBySlideId: ReadonlyMap<string, string>;
  scopeDocumentId?: string;
  scopeDocTitle?: string;
  onSelectResult: (result: SearchResultItem) => void;
  onClose: () => void;
}

/**
 * Monochrome full-text search sheet for slides and attached notes.
 * Supports toggling between the active PDF and the entire offline library.
 */
export function SearchSheet({
  visible,
  items,
  notesBySlideId,
  scopeDocumentId,
  scopeDocTitle,
  onSelectResult,
  onClose,
}: SearchSheetProps) {
  const { theme } = useUnistyles();
  const [query, setQuery] = useState('');
  const [scopeCurrentOnly, setScopeCurrentOnly] = useState(Boolean(scopeDocumentId));

  useEffect(() => {
    if (visible) {
      setScopeCurrentOnly(Boolean(scopeDocumentId));
    }
  }, [scopeDocumentId, visible]);

  const results = useMemo(
    () =>
      searchSlides(items, query, notesBySlideId, {
        documentId: scopeCurrentOnly ? scopeDocumentId : undefined,
        limit: 40,
      }),
    [items, notesBySlideId, query, scopeCurrentOnly, scopeDocumentId],
  );

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={styles.dismiss} onPress={onClose} />
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title}>Search slides & notes</Text>
            <Pressable
              onPress={onClose}
              style={styles.closeBtn}
              hitSlop={8}
              accessibilityLabel="Close search"
            >
              <Icon name="close" size={16} color={theme.colors.text} />
            </Pressable>
          </View>

          <View style={styles.inputRow}>
            <Icon name="search" size={16} color={theme.colors.textSecondary} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search words, phrases, or notes…"
              placeholderTextColor={theme.colors.textSecondary}
              autoFocus
              style={styles.input}
            />
            {query.length > 0 ? (
              <Pressable onPress={() => setQuery('')} hitSlop={8}>
                <Icon name="close" size={14} color={theme.colors.textSecondary} />
              </Pressable>
            ) : null}
          </View>

          {scopeDocumentId ? (
            <View style={styles.scopeRow}>
              <Pressable
                onPress={() => setScopeCurrentOnly(true)}
                style={[styles.scopeChip, scopeCurrentOnly && styles.scopeChipActive]}
              >
                <Text
                  style={[styles.scopeText, scopeCurrentOnly && styles.scopeTextActive]}
                  numberOfLines={1}
                >
                  {scopeDocTitle ? scopeDocTitle : 'This PDF'}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setScopeCurrentOnly(false)}
                style={[styles.scopeChip, !scopeCurrentOnly && styles.scopeChipActive]}
              >
                <Text
                  style={[styles.scopeText, !scopeCurrentOnly && styles.scopeTextActive]}
                >
                  All PDFs
                </Text>
              </Pressable>
            </View>
          ) : null}

          <ScrollView contentContainerStyle={styles.results}>
            {query.trim().length === 0 ? (
              <Text style={styles.hint}>
                Type a keyword to jump straight to any slide or note.
              </Text>
            ) : results.length === 0 ? (
              <Text style={styles.hint}>No matching slides or notes.</Text>
            ) : (
              results.map((hit) => (
                <Pressable
                  key={hit.id}
                  onPress={() => {
                    onSelectResult(hit);
                    onClose();
                  }}
                  style={styles.resultCard}
                >
                  <View style={styles.resultMeta}>
                    <Text style={styles.resultDoc} numberOfLines={1}>
                      {hit.docTitle}
                    </Text>
                    <View style={styles.badgeRow}>
                      {hit.matchedIn === 'note' ? (
                        <Text style={styles.noteBadge}>Note</Text>
                      ) : null}
                      <Text style={styles.resultPage}>
                        P.{hit.sourcePageIndex + 1} · #{hit.slideIndex + 1}
                      </Text>
                    </View>
                  </View>

                  <Text style={styles.resultHeading} numberOfLines={1}>
                    <HighlightedText text={hit.heading} query={query} />
                  </Text>

                  {hit.snippet ? (
                    <Text style={styles.resultSnippet} numberOfLines={2}>
                      <HighlightedText text={hit.snippet} query={query} />
                    </Text>
                  ) : null}
                </Pressable>
              ))
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

export function HighlightedText({ text, query }: { text: string; query: string }) {
  const segments = useMemo(() => splitHighlightSegments(text, query), [query, text]);
  return (
    <>
      {segments.map((seg, idx) =>
        seg.highlighted ? (
          <Text key={idx} style={styles.highlight}>
            {seg.text}
          </Text>
        ) : (
          <React.Fragment key={idx}>{seg.text}</React.Fragment>
        ),
      )}
    </>
  );
}

const styles = StyleSheet.create((theme) => ({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.34)',
  },
  dismiss: {
    flex: 1,
    width: '100%',
  },
  sheet: {
    width: '100%',
    maxWidth: 460,
    maxHeight: '78%',
    backgroundColor: theme.colors.surface,
    borderTopWidth: 1,
    borderTopColor: theme.colors.outlineVariant,
    borderTopLeftRadius: theme.radius.xl,
    borderTopRightRadius: theme.radius.xl,
    padding: theme.spacing.lg,
    gap: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  title: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 16,
    fontWeight: '600',
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surfaceVariant,
    borderRadius: 8,
    paddingHorizontal: 12,
    height: 40,
  },
  input: {
    flex: 1,
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 14,
    padding: 0,
  },
  scopeRow: {
    flexDirection: 'row',
    gap: 6,
  },
  scopeChip: {
    maxWidth: '62%',
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    borderRadius: theme.radius.full,
    paddingHorizontal: 12,
    paddingVertical: 5,
    backgroundColor: theme.colors.surface,
  },
  scopeChipActive: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  scopeText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 12,
    fontWeight: '500',
  },
  scopeTextActive: {
    color: theme.colors.onPrimary,
  },
  results: {
    gap: 8,
    paddingBottom: 16,
  },
  hint: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 13,
    textAlign: 'center',
    paddingVertical: 20,
  },
  resultCard: {
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surfaceVariant,
    borderRadius: theme.radius.md,
    padding: 12,
    gap: 4,
  },
  resultMeta: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  resultDoc: {
    flex: 1,
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 11,
    fontWeight: '500',
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  noteBadge: {
    fontFamily: theme.fonts.mono,
    color: theme.colors.onPrimary,
    backgroundColor: theme.colors.primary,
    fontSize: 9,
    fontWeight: '600',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
  },
  resultPage: {
    fontFamily: theme.fonts.mono,
    color: theme.colors.textSecondary,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  resultHeading: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  resultSnippet: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 13,
    lineHeight: 18,
  },
  highlight: {
    backgroundColor: theme.colors.primary,
    color: theme.colors.onPrimary,
    fontWeight: '600',
  },
}));
