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

  useEffect(() => {
    if (visible) {
      setText(initialBody);
      setError(null);
    }
  }, [initialBody, visible]);

  const handleSave = async () => {
    const trimmed = text.trim();
    if (!trimmed) {
      setError('Write a short note before saving.');
      return;
    }
    await onSave(trimmed);
    onClose();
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
                onPress={() => {
                  void onDelete().then(onClose);
                }}
                style={styles.secondaryBtn}
              >
                <Text style={styles.secondaryBtnText}>Delete</Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => void handleSave()}
              style={styles.primaryBtn}
            >
              <Text style={styles.primaryBtnText}>Save note</Text>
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
  activeIndex: number;
  onJump: (index: number) => void;
  onClose: () => void;
}

export function JumpSheet({
  visible,
  slides,
  activeIndex,
  onJump,
  onClose,
}: JumpSheetProps) {
  const { theme } = useUnistyles();

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={styles.backdropDismiss} onPress={onClose} />
        <View style={styles.jumpSheet}>
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle}>
              Jump to slide ({slides.length})
            </Text>
            <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
              <Icon name="close" size={16} color={theme.colors.text} />
            </Pressable>
          </View>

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
                    P.{slide.anchor.sourcePageIndex + 1}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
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
    maxWidth: 420,
    maxHeight: '62%',
    backgroundColor: theme.colors.surface,
    borderTopWidth: 1,
    borderTopColor: theme.colors.outlineVariant,
    borderTopLeftRadius: theme.radius.xl,
    borderTopRightRadius: theme.radius.xl,
    padding: theme.spacing.lg,
    gap: theme.spacing.md,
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
