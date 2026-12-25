import React, { useCallback } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSelector } from '@legendapp/state/react';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { PDF_SECURITY_LIMITS } from '@scroll/contracts';
import { pickAndImportPdf } from '../src/import/importPdf';
import { uiState$ } from '../src/state/uiState';
import { BottomNav } from '../src/ui/BottomNav';
import { Icon } from '../src/ui/Icon';
import { ResponsiveShell } from '../src/ui/ResponsiveShell';

export default function ConvertScreen() {
  const router = useRouter();
  const { theme } = useUnistyles();

  const isImporting = useSelector(uiState$.isImporting);
  const importError = useSelector(uiState$.importError);

  const handlePickPdf = useCallback(async () => {
    uiState$.importError.set(null);
    uiState$.isImporting.set(true);
    try {
      const result = await pickAndImportPdf();
      if (result.status === 'error') {
        uiState$.importError.set(result.message);
        return;
      }
      if (result.status === 'imported') {
        uiState$.libraryRevision.set((prev) => prev + 1);
        router.push(`/reader/${result.document.id}`);
      }
    } catch (err: unknown) {
      uiState$.importError.set(
        err instanceof Error ? err.message : 'PDF import failed.',
      );
    } finally {
      uiState$.isImporting.set(false);
    }
  }, [router]);

  return (
    <ResponsiveShell maxWidth={420}>
      <View style={styles.topHeader}>
        <View>
          <Text style={styles.subLabel}>Local Engine</Text>
          <Text style={styles.pageTitle}>Convert PDF</Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.body}>
        <View style={styles.dropCard}>
          <View style={styles.dropIcon}>
            <Icon name="convert" size={24} color={theme.colors.onPrimary} />
          </View>
          <Text style={styles.dropTitle}>Turn any PDF into vertical reels</Text>
          <Text style={styles.dropBody}>
            Files are validated and hashed directly on your device. Nothing is
            uploaded to a server.
          </Text>
          <Pressable
            onPress={() => void handlePickPdf()}
            disabled={isImporting}
            style={styles.primaryBtn}
          >
            <Text style={styles.primaryBtnText}>
              {isImporting ? 'Verifying PDF…' : 'Choose PDF file'}
            </Text>
          </Pressable>
        </View>

        {importError ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorLabel}>REJECTED</Text>
            <Text style={styles.errorText}>{importError}</Text>
          </View>
        ) : null}

        <View style={styles.checksCard}>
          <Text style={styles.checksLabel}>SAFETY CHECKS</Text>
          <CheckRow title="Magic header" detail="%PDF- signature verified first" />
          <CheckRow
            title="File size cap"
            detail={`${Math.round(PDF_SECURITY_LIMITS.maxPdfBytes / (1024 * 1024))} MB maximum`}
          />
          <CheckRow
            title="Bitmap cap"
            detail={`${PDF_SECURITY_LIMITS.maxBitmapWidthPx}×${PDF_SECURITY_LIMITS.maxBitmapHeightPx}px render ceiling`}
          />
          <CheckRow
            title="Sandbox isolation"
            detail="No PDF scripts, XFA forms, or URI actions"
          />
          <CheckRow
            title="Extraction status"
            detail="Verified import active now · PDFium / pdf.js Worker in T3"
          />
        </View>
      </ScrollView>

      <BottomNav active="convert" />
    </ResponsiveShell>
  );
}

function CheckRow({ title, detail }: { title: string; detail: string }) {
  return (
    <View style={styles.checkRow}>
      <Text style={styles.checkTitle}>{title}</Text>
      <Text style={styles.checkDetail}>{detail}</Text>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  topHeader: {
    paddingHorizontal: theme.spacing.page,
    paddingTop: 14,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.outlineVariant,
  },
  subLabel: {
    fontFamily: theme.fonts.body,
    fontSize: 12,
    color: theme.colors.textSecondary,
    fontWeight: '500',
  },
  pageTitle: {
    fontFamily: theme.fonts.display,
    color: theme.colors.text,
    fontSize: 30,
    lineHeight: 34,
    fontWeight: '400',
  },
  body: {
    padding: theme.spacing.page,
    gap: 16,
  },
  dropCard: {
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.xl,
    padding: 24,
    alignItems: 'center',
    gap: 12,
  },
  dropIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: theme.colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dropTitle: {
    fontFamily: theme.fonts.display,
    color: theme.colors.text,
    fontSize: 26,
    lineHeight: 30,
    textAlign: 'center',
  },
  dropBody: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  primaryBtn: {
    marginTop: 4,
    backgroundColor: theme.colors.primary,
    borderRadius: theme.radius.full,
    paddingHorizontal: 24,
    paddingVertical: 13,
  },
  primaryBtnText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.onPrimary,
    fontSize: 14,
    fontWeight: '600',
  },
  errorCard: {
    borderWidth: 1,
    borderColor: theme.colors.primary,
    backgroundColor: theme.colors.surfaceVariant,
    borderRadius: theme.radius.DEFAULT,
    padding: 14,
    gap: 4,
  },
  errorLabel: {
    fontFamily: theme.fonts.mono,
    color: theme.colors.text,
    fontSize: 11,
    fontWeight: '500',
  },
  errorText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 13,
    lineHeight: 19,
  },
  checksCard: {
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surfaceVariant,
    borderRadius: theme.radius.lg,
    padding: 16,
    gap: 12,
  },
  checksLabel: {
    fontFamily: theme.fonts.mono,
    color: theme.colors.textSecondary,
    fontSize: 11,
    letterSpacing: 0.4,
    fontWeight: '500',
  },
  checkRow: {
    borderTopWidth: 1,
    borderTopColor: theme.colors.outlineVariant,
    paddingTop: 10,
    gap: 2,
  },
  checkTitle: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  checkDetail: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 12,
    lineHeight: 17,
  },
}));
