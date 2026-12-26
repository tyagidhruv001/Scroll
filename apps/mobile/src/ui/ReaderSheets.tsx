import React, { useEffect, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type { Slide } from '@scroll/contracts';
import type { ActiveReaderChapter } from '../state/uiState';
import { Icon } from './Icon';

interface NoteSheetProps {
  visible: boolean;
  slideHeading: string;
  initialBody: string;
  onSave: (body: string) => Promise<void>;
  onDelete: () => Promise<void>;
  onClose: () => void;
}

export function NoteSheet({
  visible,
  slideHeading,
  initialBody,
  onSave,
  onDelete,
  onClose,
}: NoteSheetProps) {
  const { theme } = useUnistyles();
  const [text, setText] = useState(initialBody);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (visible) {
      setText(initialBody);
      setError(null);
      setSaving(false);
    }
  }, [initialBody, visible]);

  const handleSave = async () => {
    const trimmed = text.trim();
    if (!trimmed) {
      setError('Write a short note before saving.');
      return;
    }
    setSaving(true);
    try {
      await onSave(trimmed);
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not save note.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    setSaving(true);
    try {
      await onDelete();
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not delete note.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={styles.backdropDismiss} onPress={onClose} />
        <View style={styles.sheet}>
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle} numberOfLines={1}>
              Note · {slideHeading}
            </Text>
            <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
              <Icon name="close" size={16} color={theme.colors.text} />
            </Pressable>
          </View>

          <TextInput
            value={text}
            onChangeText={(value) => {
              setText(value);
              if (error) setError(null);
            }}
            placeholder="Capture one line in your own words…"
            placeholderTextColor={theme.colors.textSecondary}
            multiline
            maxLength={1000}
            autoFocus
            style={styles.input}
          />

          <View style={styles.noteMetaRow}>
            <Text style={styles.charCount}>{text.length} / 1000</Text>
            {error ? <Text style={styles.errorText}>{error}</Text> : null}
          </View>

          <View style={styles.sheetActions}>
            {initialBody.length > 0 ? (
              <Pressable
                onPress={() => void handleDelete()}
                disabled={saving}
                style={styles.secondaryBtn}
              >
                <Text style={styles.secondaryBtnText}>Delete</Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => void handleSave()}
              disabled={saving}
              style={styles.primaryBtn}
            >
              <Text style={styles.primaryBtnText}>{saving ? 'Saving…' : 'Save note'}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

interface JumpSheetProps {
  visible: boolean;
  slides: readonly Slide[];
  chapters: readonly ActiveReaderChapter[];
  activeIndex: number;
  initialTab?: 'chapters' | 'grid';
  onJump: (index: number) => void;
  onClose: () => void;
}

export function JumpSheet({
  visible,
  slides,
  chapters,
  activeIndex,
  initialTab,
  onJump,
  onClose,
}: JumpSheetProps) {
  const { theme } = useUnistyles();
  const [tab, setTab] = useState<'chapters' | 'grid'>(
    initialTab ?? (chapters.length > 0 ? 'chapters' : 'grid'),
  );
  const [jumpInput, setJumpInput] = useState('');

  useEffect(() => {
    if (visible) {
      setTab(initialTab ?? (chapters.length > 0 ? 'chapters' : 'grid'));
      setJumpInput('');
    }
  }, [chapters.length, initialTab, visible]);

  const handleGoToSlide = () => {
    const parsed = Number.parseInt(jumpInput.trim(), 10);
    if (!Number.isFinite(parsed) || slides.length === 0) {
      return;
    }
    const target = Math.max(0, Math.min(slides.length - 1, parsed - 1));
    onJump(target);
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={styles.backdropDismiss} onPress={onClose} />
        <View style={styles.jumpSheet}>
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle}>
              Navigate ({slides.length} slides)
            </Text>
            <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
              <Icon name="close" size={16} color={theme.colors.text} />
            </Pressable>
          </View>

          <View style={styles.jumpTabs}>
            <Pressable
              onPress={() => setTab('chapters')}
              style={[styles.jumpTab, tab === 'chapters' && styles.jumpTabActive]}
            >
              <Text style={[styles.jumpTabText, tab === 'chapters' && styles.jumpTabTextActive]}>
                Chapters ({chapters.length})
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setTab('grid')}
              style={[styles.jumpTab, tab === 'grid' && styles.jumpTabActive]}
            >
              <Text style={[styles.jumpTabText, tab === 'grid' && styles.jumpTabTextActive]}>
                Slides ({slides.length})
              </Text>
            </Pressable>
          </View>

          <View style={styles.jumpInputRow}>
            <TextInput
              value={jumpInput}
              onChangeText={(v) => setJumpInput(v.replace(/[^0-9]/g, ''))}
              onSubmitEditing={handleGoToSlide}
              placeholder={`Go to slide 1–${slides.length}`}
              placeholderTextColor={theme.colors.textSecondary}
              keyboardType="number-pad"
              returnKeyType="go"
              style={styles.jumpInput}
            />
            <Pressable onPress={handleGoToSlide} style={styles.jumpGoBtn}>
              <Text style={styles.jumpGoText}>Go</Text>
            </Pressable>
          </View>

          {tab === 'chapters' ? (
            <ScrollView contentContainerStyle={styles.chapterList}>
              {chapters.length === 0 ? (
                <Text style={styles.emptyChapterText}>
                  No chapter headings detected in this PDF. Use Slides or the jump box above.
                </Text>
              ) : (
                chapters.map((chapter, idx) => {
                  const nextChapterStart = chapters[idx + 1]?.slideIndex ?? slides.length;
                  const active =
                    activeIndex >= chapter.slideIndex && activeIndex < nextChapterStart;
                  return (
                    <Pressable
                      key={`${chapter.slideIndex}-${chapter.label}`}
                      onPress={() => {
                        onJump(chapter.slideIndex);
                        onClose();
                      }}
                      style={[styles.chapterRow, active && styles.chapterRowActive]}
                    >
                      <Text
                        style={[styles.chapterTitle, active && styles.gridNumActive]}
                        numberOfLines={1}
                      >
                        {chapter.label}
                      </Text>
                      <Text style={[styles.chapterMeta, active && styles.gridNumActive]}>
                        Slide {chapter.slideIndex + 1} · Page {chapter.pageNumber}
                      </Text>
                    </Pressable>
                  );
                })
              )}
            </ScrollView>
          ) : (
            <ScrollView contentContainerStyle={styles.grid}>
              {slides.map((slide, index) => {
                const selected = index === activeIndex;
                const isChapter = slide.variant === 'chapter';
                return (
                  <Pressable
                    key={slide.id}
                    onPress={() => {
                      onJump(index);
                      onClose();
                    }}
                    style={[
                      styles.gridCell,
                      isChapter && !selected && styles.gridCellChapter,
                      selected && styles.gridCellActive,
                    ]}
                  >
                    <Text style={[styles.gridNum, selected && styles.gridNumActive]}>
                      {String(index + 1).padStart(2, '0')}
                    </Text>
                    <Text style={[styles.gridPage, selected && styles.gridNumActive]}>
                      Page {slide.anchor.sourcePageIndex + 1}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
}

export function ToastBanner({ message }: { message: string | null }) {
  if (!message) {
    return null;
  }
  return (
    <View style={styles.toastWrap} pointerEvents="none">
      <View style={styles.toast}>
        <Text style={styles.toastText}>{message}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.28)',
  },
  backdropDismiss: {
    flex: 1,
    width: '100%',
  },
  sheet: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: theme.colors.surface,
    borderTopWidth: 1,
    borderTopColor: theme.colors.outlineVariant,
    borderTopLeftRadius: theme.radius.xl,
    borderTopRightRadius: theme.radius.xl,
    padding: theme.spacing.lg,
    gap: theme.spacing.md,
  },
  jumpSheet: {
    width: '100%',
    maxWidth: 460,
    maxHeight: '72%',
    backgroundColor: theme.colors.surface,
    borderTopWidth: 1,
    borderTopColor: theme.colors.outlineVariant,
    borderTopLeftRadius: theme.radius.xl,
    borderTopRightRadius: theme.radius.xl,
    padding: theme.spacing.lg,
    gap: 12,
  },
  jumpTabs: {
    flexDirection: 'row',
    gap: 6,
    padding: 3,
    borderRadius: 10,
    backgroundColor: theme.colors.surfaceVariant,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
  },
  jumpTab: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 7,
    alignItems: 'center',
  },
  jumpTabActive: {
    backgroundColor: theme.colors.primary,
  },
  jumpTabText: {
    fontFamily: theme.fonts.body,
    fontSize: 13,
    fontWeight: '500',
    color: theme.colors.textSecondary,
  },
  jumpTabTextActive: {
    color: theme.colors.onPrimary,
    fontWeight: '600',
  },
  jumpInputRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  jumpInput: {
    flex: 1,
    height: 36,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surfaceVariant,
    borderRadius: 8,
    paddingHorizontal: 12,
    fontFamily: theme.fonts.mono,
    fontSize: 13,
    color: theme.colors.text,
  },
  jumpGoBtn: {
    height: 36,
    paddingHorizontal: 16,
    borderRadius: 8,
    backgroundColor: theme.colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  jumpGoText: {
    fontFamily: theme.fonts.body,
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.onPrimary,
  },
  chapterList: {
    gap: 6,
    paddingBottom: theme.spacing.md,
  },
  chapterRow: {
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surfaceVariant,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 2,
  },
  chapterRowActive: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  chapterTitle: {
    fontFamily: theme.fonts.body,
    fontSize: 14,
    fontWeight: '600',
    color: theme.colors.text,
  },
  chapterMeta: {
    fontFamily: theme.fonts.mono,
    fontSize: 11,
    color: theme.colors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  emptyChapterText: {
    fontFamily: theme.fonts.body,
    fontSize: 13,
    color: theme.colors.textSecondary,
    paddingVertical: 16,
    textAlign: 'center',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  sheetTitle: {
    flex: 1,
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
  input: {
    minHeight: 108,
    maxHeight: 200,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surfaceVariant,
    borderRadius: theme.radius.DEFAULT,
    padding: theme.spacing.md,
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 15,
    lineHeight: 22,
    textAlignVertical: 'top',
  },
  noteMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  charCount: {
    fontFamily: theme.fonts.mono,
    color: theme.colors.textSecondary,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  errorText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 12,
    fontWeight: '600',
  },
  sheetActions: {
    flexDirection: 'row',
    gap: theme.spacing.sm,
  },
  primaryBtn: {
    flex: 1,
    backgroundColor: theme.colors.primary,
    borderRadius: theme.radius.full,
    paddingVertical: 12,
    alignItems: 'center',
  },
  primaryBtnText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.onPrimary,
    fontSize: 14,
    fontWeight: '600',
  },
  secondaryBtn: {
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    borderRadius: theme.radius.full,
    paddingVertical: 12,
    paddingHorizontal: theme.spacing.md,
    alignItems: 'center',
  },
  secondaryBtnText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 14,
    fontWeight: '500',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingBottom: theme.spacing.md,
  },
  gridCell: {
    width: 60,
    height: 52,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surfaceVariant,
    borderRadius: theme.radius.DEFAULT,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  gridCellChapter: {
    borderColor: theme.colors.primary,
    borderWidth: 1.5,
  },
  gridCellActive: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  gridNum: {
    fontFamily: theme.fonts.mono,
    color: theme.colors.text,
    fontSize: 13,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  gridPage: {
    fontFamily: theme.fonts.mono,
    color: theme.colors.textSecondary,
    fontSize: 10,
    fontVariant: ['tabular-nums'],
  },
  gridNumActive: {
    color: theme.colors.onPrimary,
  },
  toastWrap: {
    position: 'absolute',
    bottom: 72,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  toast: {
    backgroundColor: theme.colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: theme.radius.full,
  },
  toastText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.onPrimary,
    fontSize: 12,
    fontWeight: '600',
  },
}));
