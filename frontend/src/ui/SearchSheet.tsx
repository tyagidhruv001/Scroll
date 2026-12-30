import React, { useEffect, useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSelector } from '@legendapp/state/react';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import {
  searchSlides,
  splitHighlightSegments,
  type SearchResultItem,
} from '../search/searchSlides';
import { uiState$ } from '../state/uiState';
import type { FeedSlideItem } from '../storage/types';
import { glassSurface } from './glass';
import { Icon } from './Icon';
import { resolveEffectiveDark } from './themeUtils';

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
 * Monochrome frosted-glass full-text search sheet for slides and attached notes.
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
  const insets = useSafeAreaInsets();
  const themeMode = useSelector(uiState$.themeMode);
  const isDark = resolveEffectiveDark(themeMode);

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
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <Pressable style={styles.dismiss} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            { paddingBottom: Math.max(20, insets.bottom + 14) },
            glassSurface(isDark, 'modal'),
          ]}
        >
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
            <Icon name="search" size={16} color={theme.colors.textMuted} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search words, phrases, or notes…"
              placeholderTextColor={theme.colors.textMuted}
              autoFocus
              style={styles.input}
            />
            {query.length > 0 ? (
              <Pressable onPress={() => setQuery('')} hitSlop={8} accessibilityLabel="Clear search">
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
      </KeyboardAvoidingView>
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
    maxWidth: 480,
    maxHeight: '80%',
    backgroundColor: theme.colors.glassCardStrong,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: theme.colors.glassBorder,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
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
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.surfaceVariant,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.surfaceVariant,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 42,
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
    borderColor: theme.colors.glassBorder,
    borderRadius: theme.radius.full,
    paddingHorizontal: 12,
    paddingVertical: 5,
    backgroundColor: theme.colors.surfaceVariant,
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
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.surfaceVariant,
    borderRadius: 12,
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
    color: theme.colors.textMuted,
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