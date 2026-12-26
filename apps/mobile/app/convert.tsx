import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { useRouter } from 'expo-router';
import { useSelector } from '@legendapp/state/react';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { PDF_SECURITY_LIMITS } from '@scroll/contracts';
import { importPdfFile, pickAndImportPdf, type ImportPdfResult } from '../src/import/importPdf';
import { WEB_PDF_BUDGET } from '../src/pdf/webMemoryBudget';
import { uiState$ } from '../src/state/uiState';
import { BottomNav } from '../src/ui/BottomNav';
import { Icon } from '../src/ui/Icon';
import { PdfDropZone } from '../src/ui/PdfDropZone';
import { ToastBanner } from '../src/ui/ReaderSheets';
import { ResponsiveShell } from '../src/ui/ResponsiveShell';

export default function ConvertScreen() {
  const router = useRouter();
  const { theme } = useUnistyles();
  const { width } = useWindowDimensions();
  const isWide = width >= 860;

  const isImporting = useSelector(uiState$.isImporting);
  const importProgress = useSelector(uiState$.importProgress);
  const importError = useSelector(uiState$.importError);
  const toastMessage = useSelector(uiState$.toastMessage);

  const [dragActive, setDragActive] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      abortRef.current?.abort();
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    uiState$.toastMessage.set(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      uiState$.toastMessage.set(null);
    }, 2000);
  }, []);

  const runImport = useCallback(
    async (
      runner: (
        onProgress: (p: {
          currentPage: number;
          totalPages: number;
          phase?: 'hashing' | 'converting';
        }) => void,
        signal: AbortSignal,
      ) => Promise<ImportPdfResult>,
    ) => {
      const controller = new AbortController();
      abortRef.current = controller;
      uiState$.importError.set(null);
      uiState$.importProgress.set(null);
      uiState$.isImporting.set(true);
      try {
        const result = await runner((progress) => {
          uiState$.importProgress.set(progress);
        }, controller.signal);
        if (result.status === 'canceled') {
          if (controller.signal.aborted) {
            showToast('Conversion canceled');
          }
          return;
        }
        if (result.status === 'error') {
          uiState$.importError.set(result.message);
          return;
        }
        uiState$.libraryRevision.set((prev) => prev + 1);
        if (result.note) {
          showToast(result.note);
        } else if (result.truncated) {
          showToast(`Converted within browser memory budget (${WEB_PDF_BUDGET.maxPages} pages / ${WEB_PDF_BUDGET.maxSlides} slides)`);
        }
        router.push(`/reader/${result.document.id}`);
      } catch (err: unknown) {
        uiState$.importError.set(
          err instanceof Error ? err.message : 'PDF import failed.',
        );
      } finally {
        abortRef.current = null;
        uiState$.isImporting.set(false);
        uiState$.importProgress.set(null);
      }
    },
    [router, showToast],
  );

  const handlePickPdf = useCallback(() => {
    void runImport((onProgress, signal) => pickAndImportPdf(onProgress, signal));
  }, [runImport]);

  const handleDropFile = useCallback(
    (file: unknown) => {
      void runImport((onProgress, signal) => importPdfFile(file, onProgress, signal));
    },
    [runImport],
  );

  const handleCancel = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const progressPct =
    importProgress && importProgress.totalPages > 0
      ? Math.max(4, Math.min(100, Math.round((importProgress.currentPage / importProgress.totalPages) * 100)))
      : 0;

  return (
    <ResponsiveShell activeNav="convert" variant="workspace">
      <View style={[styles.topHeader, isWide && styles.topHeaderWide]}>
        <View>
          <Text style={styles.subLabel}>Local engine</Text>
          <Text style={styles.pageTitle}>Convert PDF</Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={[styles.body, isWide && styles.bodyWide]}>
        <View style={[styles.layout, isWide && styles.layoutWide]}>
          <View style={isWide ? styles.dropColWide : undefined}>
            <PdfDropZone
              disabled={isImporting}
              onFileDropped={handleDropFile}
              onDragStateChange={setDragActive}
            >
              <View style={[styles.dropCard, dragActive && styles.dropCardActive]}>
                <View style={styles.dropIcon}>
                  <Icon name="convert" size={24} color={theme.colors.onPrimary} />
                </View>
                <Text style={styles.dropTitle}>
                  {dragActive ? 'Drop PDF to convert' : 'Turn any PDF into vertical scrolls'}
                </Text>
                <Text style={styles.dropBody}>
                  Files are validated and hashed directly on your device. Nothing is uploaded to a
                  server.
                </Text>

                {isImporting ? (
                  <View style={styles.progressBox}>
                    <View style={styles.progressTrack}>
                      <View style={[styles.progressFill, { width: `${progressPct}%` }]} />
                    </View>
                    <Text style={styles.progressLabel}>
                      {importProgress
                        ? importProgress.phase === 'hashing'
                          ? `Hashing chunk ${importProgress.currentPage} / ${importProgress.totalPages} MB (${progressPct}%)`
                          : `Converting page ${importProgress.currentPage} / ${importProgress.totalPages} (${progressPct}%)`
                        : 'Verifying %PDF- header'}
                    </Text>
                    <Pressable onPress={handleCancel} style={styles.cancelBtn}>
                      <Text style={styles.cancelBtnText}>Cancel</Text>
                    </Pressable>
                  </View>
                ) : (
                  <>
                    <Pressable
                      onPress={handlePickPdf}
                      style={({ hovered }) => [
                        styles.primaryBtn,
                        hovered && styles.primaryBtnHover,
                      ]}
                    >
                      <Text style={styles.primaryBtnText}>Choose PDF file</Text>
                    </Pressable>
                    {Platform.OS === 'web' ? (
                      <Text style={styles.dropHint}>Or drag and drop a .pdf file here</Text>
                    ) : null}
                  </>
                )}
              </View>
            </PdfDropZone>

            {importError ? (
              <View style={styles.errorCard}>
                <Text style={styles.errorLabel}>Rejected</Text>
                <Text style={styles.errorText}>{importError}</Text>
              </View>
            ) : null}
          </View>

          <View style={[styles.checksCard, isWide && styles.checksColWide]}>
            <Text style={styles.checksLabel}>Safety checks</Text>
            <CheckRow title="Magic header" detail="%PDF- signature verified first" />
            <CheckRow
              title="File size cap"
              detail={
                Platform.OS === 'web'
                  ? `${Math.round(WEB_PDF_BUDGET.maxPdfBytes / (1024 * 1024))} MB browser limit (25 MB page-viewer cache)`
                  : `${Math.round(PDF_SECURITY_LIMITS.maxPdfBytes / (1024 * 1024))} MB maximum`
              }
            />
            <CheckRow
              title="Memory budget"
              detail={`1 MB stream hash · 64 KB range load · ${WEB_PDF_BUDGET.maxPages} pages / ${Math.round(WEB_PDF_BUDGET.maxExtractedChars / 1_000_000)}M chars`}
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
              title="Extraction engine"
              detail="Web pdf.js worker (200-page cap) · Native PDFium / PDFKit next"
            />
          </View>
        </View>
      </ScrollView>

      <ToastBanner message={toastMessage} />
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
    paddingHorizontal: 16,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.outlineVariant,
  },
  topHeaderWide: {
    paddingHorizontal: 32,
  },
  subLabel: {
    fontFamily: theme.fonts.body,
    fontSize: 12,
    lineHeight: 16,
    color: theme.colors.textSecondary,
    fontWeight: '400',
  },
  pageTitle: {
    fontFamily: theme.fonts.display,
    color: theme.colors.text,
    fontSize: 32,
    lineHeight: 36,
    fontWeight: '400',
  },
  body: {
    padding: 16,
    paddingBottom: 32,
  },
  bodyWide: {
    padding: 32,
  },
  layout: {
    gap: 16,
  },
  layoutWide: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 24,
  },
  dropColWide: {
    flex: 1.3,
    gap: 16,
  },
  checksColWide: {
    flex: 1,
  },
  dropCard: {
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
    borderRadius: 16,
    padding: 32,
    alignItems: 'center',
    gap: 12,
  },
  dropCardActive: {
    borderColor: theme.colors.primary,
    borderWidth: 2,
    borderStyle: 'dashed',
    backgroundColor: theme.colors.surfaceVariant,
  },
  dropHint: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 12,
    lineHeight: 16,
  },
  progressBox: {
    width: '100%',
    alignItems: 'center',
    gap: 12,
    marginTop: 4,
  },
  progressTrack: {
    width: '100%',
    height: 6,
    borderRadius: 3,
    backgroundColor: theme.colors.surfaceContainer,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: theme.colors.primary,
  },
  progressLabel: {
    fontFamily: theme.fonts.mono,
    color: theme.colors.textSecondary,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  cancelBtn: {
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  cancelBtnText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 13,
    fontWeight: '500',
  },
  dropIcon: {
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: theme.colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dropTitle: {
    fontFamily: theme.fonts.display,
    color: theme.colors.text,
    fontSize: 28,
    lineHeight: 32,
    textAlign: 'center',
  },
  dropBody: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    maxWidth: 380,
  },
  primaryBtn: {
    marginTop: 4,
    backgroundColor: theme.colors.primary,
    borderRadius: 8,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  primaryBtnHover: {
    opacity: 0.88,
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
    borderRadius: 12,
    padding: 16,
    gap: 4,
  },
  errorLabel: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 12,
    fontWeight: '600',
  },
  errorText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 13,
    lineHeight: 20,
  },
  checksCard: {
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surfaceVariant,
    borderRadius: 16,
    padding: 20,
    gap: 12,
  },
  checksLabel: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  checkRow: {
    borderTopWidth: 1,
    borderTopColor: theme.colors.outlineVariant,
    paddingTop: 12,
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
