import React from 'react';
import { Modal, Pressable, Text, View } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Icon } from './Icon';

export interface OriginalPdfPageModalProps {
  visible: boolean;
  documentId: string;
  docTitle: string;
  initialPageIndex: number;
  pageCount: number;
  onOpenJump: () => void;
  onClose: () => void;
}

/**
 * Native placeholder until T3-Native renders pages via PDFium (Android) / PDFKit (iOS).
 */
export function OriginalPdfPageModal({
  visible,
  docTitle,
  initialPageIndex,
  pageCount,
  onOpenJump,
  onClose,
}: OriginalPdfPageModalProps) {
  const { theme } = useUnistyles();

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={styles.dismiss} onPress={onClose} />
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title} numberOfLines={1}>
              {docTitle} · P. {initialPageIndex + 1} / {Math.max(1, pageCount)}
            </Text>
            <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
              <Icon name="close" size={16} color={theme.colors.text} />
            </Pressable>
          </View>
          <Text style={styles.message}>
            Original PDF page rendering arrives on mobile with PDFium (Android) and PDFKit (iOS).
          </Text>
          <View style={styles.actions}>
            <Pressable
              onPress={() => {
                onClose();
                onOpenJump();
              }}
              style={styles.primaryBtn}
            >
              <Text style={styles.primaryBtnText}>Jump to slide</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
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
    maxWidth: 440,
    backgroundColor: theme.colors.glassCardStrong,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: theme.colors.glassBorder,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: theme.spacing.lg,
    gap: theme.spacing.md,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  title: {
    flex: 1,
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 15,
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
  message: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 14,
    lineHeight: 20,
  },
  actions: {
    flexDirection: 'row',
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
}));