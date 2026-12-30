import React, { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, Text, View } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { PDF_SECURITY_LIMITS } from '@scroll/contracts';
import {
  createRangeDocumentOptions,
  loadPdfJs,
  type PdfJsDocLike,
  type PdfJsLoadingTaskLike,
  type PdfJsRenderTaskLike,
} from '../pdf/loadPdfJs.web';
import { getPdfBlobDetailed } from '../pdf/pdfBlobStore.web';
import { raceWithTeardown } from '../pdf/streamExtract';
import { clampPdfRenderScale, isValidBitmapDimensions } from '../pdf/renderScale';
import { useSelector } from '@legendapp/state/react';
import { uiState$ } from '../state/uiState';
import { glassSurface } from './glass';
import { Icon } from './Icon';
import { resolveEffectiveDark } from './themeUtils';
import type { OriginalPdfPageModalProps } from './OriginalPdfPageModal';

const ZOOM_PRESETS = [1, 1.5, 2] as const;

type ViewerState =
  | { status: 'loading' }
  | { status: 'missing' }
  | { status: 'error'; message: string }
  | { status: 'ready'; totalPages: number };

/**
 * Web-only Original PDF Page Viewer modal.
 * Renders directly from the local-only `scroll-pdf-blobs` IndexedDB store using
 * vendored `pdfjs-dist@6.5.438` (zero CDN, zero annotation/JS execution, <=2048px cap).
 */
export function OriginalPdfPageModal({
  visible,
  documentId,
  docTitle,
  initialPageIndex,
  pageCount,
  onOpenJump,
  onClose,
}: OriginalPdfPageModalProps) {
  const { theme } = useUnistyles();
  const themeMode = useSelector(uiState$.themeMode);
  const isDark = resolveEffectiveDark(themeMode);

  const [viewerState, setViewerState] = useState<ViewerState>({ status: 'loading' });
  const [pageNumber, setPageNumber] = useState(Math.max(1, initialPageIndex + 1));
  const [zoom, setZoom] = useState<(typeof ZOOM_PRESETS)[number]>(1);
  const [isRendering, setIsRendering] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const docRef = useRef<PdfJsDocLike | null>(null);
  const taskRef = useRef<PdfJsLoadingTaskLike | null>(null);
  const abortRangeRef = useRef<(() => void) | null>(null);
  const renderTaskRef = useRef<PdfJsRenderTaskLike | null>(null);
  const renderPromiseRef = useRef<Promise<unknown>>(Promise.resolve());
  const annotationDisableModeRef = useRef<number>(0);

  // Sync page when modal opens for a slide.
  useEffect(() => {
    if (visible) {
      setPageNumber(Math.max(1, initialPageIndex + 1));
      setZoom(1);
      setRenderError(null);
    }
  }, [initialPageIndex, visible]);

  // Open local PDF blob when visible; clean up completely on close/unmount.
  useEffect(() => {
    if (!visible) {
      return;
    }

    let cancelled = false;
    setViewerState({ status: 'loading' });
    setRenderError(null);

    const abortController = new AbortController();

    const open = async () => {
      const blobRes = await getPdfBlobDetailed(documentId);
      if (cancelled) return;
      if (!blobRes.ok) {
        setViewerState({ status: 'error', message: blobRes.message });
        return;
      }
      if (!blobRes.blob) {
        setViewerState({ status: 'missing' });
        return;
      }

      const pdfjs = await loadPdfJs();
      if (cancelled) return;
      annotationDisableModeRef.current = pdfjs.AnnotationMode?.DISABLE ?? 0;

      const range = createRangeDocumentOptions(pdfjs, blobRes.blob);
      abortRangeRef.current = range.abortRange;
      const loadingTask = pdfjs.getDocument(range.params);
      taskRef.current = loadingTask;

      const teardownOpen = () => {
        range.abortRange();
        void loadingTask.destroy().catch(() => undefined);
      };

      const pdfDoc = await raceWithTeardown(
        loadingTask.promise,
        abortController.signal,
        PDF_SECURITY_LIMITS.renderTimeoutMs,
        'Opening PDF page',
        teardownOpen,
      );
      if (cancelled) {
        teardownOpen();
        await pdfDoc.cleanup?.().catch(() => undefined);
        return;
      }

      docRef.current = pdfDoc;
      const total = Math.max(1, pdfDoc.numPages);
      setPageNumber((prev) => Math.max(1, Math.min(total, prev)));
      setViewerState({ status: 'ready', totalPages: total });
    };

    open().catch((err: unknown) => {
      if (cancelled) return;
      setViewerState({
        status: 'error',
        message: err instanceof Error ? err.message : 'Unable to open cached PDF.',
      });
    });

    return () => {
      cancelled = true;
      abortController.abort();
      renderTaskRef.current?.cancel();
      renderTaskRef.current = null;
      abortRangeRef.current?.();
      abortRangeRef.current = null;
      const d = docRef.current;
      const t = taskRef.current;
      docRef.current = null;
      taskRef.current = null;
      if (d && typeof d.cleanup === 'function') {
        void d.cleanup().catch(() => undefined);
      }
      if (t && typeof t.destroy === 'function') {
        void t.destroy().catch(() => undefined);
      }
      if (canvasRef.current) {
        canvasRef.current.width = 0;
        canvasRef.current.height = 0;
      }
    };
  }, [documentId, visible]);

  // Render active page onto `<canvas>` whenever page or zoom changes.
  useEffect(() => {
    if (!visible || viewerState.status !== 'ready' || !docRef.current || !canvasRef.current) {
      return;
    }

    let cancelled = false;
    setIsRendering(true);
    setRenderError(null);

    const renderAbort = new AbortController();

    const draw = async () => {
      const pdfDoc = docRef.current;
      const canvas = canvasRef.current;
      if (!pdfDoc || !canvas) return;

      // Cancel and await previous render task so PDF.js never overlaps canvas draws.
      const prevTask = renderTaskRef.current;
      if (prevTask) {
        prevTask.cancel();
        await renderPromiseRef.current.catch(() => undefined);
      }
      if (cancelled) return;

      const page = await raceWithTeardown(
        pdfDoc.getPage(pageNumber),
        renderAbort.signal,
        PDF_SECURITY_LIMITS.renderTimeoutMs,
        `Loading page ${pageNumber}`,
        () => undefined,
      );
      try {
        if (cancelled) return;
        const baseViewport = page.getViewport({ scale: 1 });
        const safeScale = clampPdfRenderScale(
          baseViewport.width,
          baseViewport.height,
          zoom * Math.min(window.devicePixelRatio || 1, 2),
        );
        const viewport = page.getViewport({ scale: safeScale });
        const targetW = Math.floor(viewport.width);
        const targetH = Math.floor(viewport.height);
        if (!isValidBitmapDimensions(targetW, targetH)) {
          throw new Error(
            `Rendered page exceeds ${PDF_SECURITY_LIMITS.maxBitmapWidthPx}×${PDF_SECURITY_LIMITS.maxBitmapHeightPx}px safety limit.`,
          );
        }

        const cssScale = clampPdfRenderScale(baseViewport.width, baseViewport.height, zoom);
        const cssViewport = page.getViewport({ scale: cssScale });

        canvas.width = targetW;
        canvas.height = targetH;
        canvas.style.width = `${Math.round(cssViewport.width)}px`;
        canvas.style.height = `${Math.round(cssViewport.height)}px`;

        const renderTask = page.render({
          canvas,
          viewport,
          annotationMode: annotationDisableModeRef.current,
        });
        renderTaskRef.current = renderTask;
        const activePromise = renderTask.promise;
        renderPromiseRef.current = activePromise;

        await raceWithTeardown(
          activePromise,
          renderAbort.signal,
          PDF_SECURITY_LIMITS.renderTimeoutMs,
          `Rendering page ${pageNumber}`,
          () => renderTask.cancel(),
        );
      } finally {
        renderTaskRef.current = null;
        page.cleanup?.();
      }
    };

    draw()
      .catch((err: unknown) => {
        if (cancelled) return;
        const name = err instanceof Error ? err.name : '';
        if (name === 'RenderingCancelledException' || name === 'StreamAbortError') return;
        setRenderError(err instanceof Error ? err.message : 'Failed to render PDF page.');
      })
      .finally(() => {
        if (!cancelled) {
          setIsRendering(false);
        }
      });

    return () => {
      cancelled = true;
      renderAbort.abort();
      renderTaskRef.current?.cancel();
    };
  }, [pageNumber, viewerState.status, visible, zoom]);

  // Keyboard navigation inside modal.
  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      } else if (event.key === 'ArrowLeft' && viewerState.status === 'ready') {
        event.preventDefault();
        setPageNumber((prev) => Math.max(1, prev - 1));
      } else if (event.key === 'ArrowRight' && viewerState.status === 'ready') {
        event.preventDefault();
        setPageNumber((prev) => Math.min(viewerState.totalPages, prev + 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, viewerState, visible]);

  const totalPages =
    viewerState.status === 'ready'
      ? viewerState.totalPages
      : Math.max(1, pageCount, initialPageIndex + 1);
  const anchorPageNumber = Math.max(1, Math.min(totalPages, initialPageIndex + 1));

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={[styles.dialog, glassSurface(isDark, 'modal')]}>
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.headerText}>
              <Text style={styles.subLabel}>Original PDF page</Text>
              <Text style={styles.title} numberOfLines={1}>
                {docTitle}
              </Text>
            </View>
            <Pressable
              onPress={onClose}
              style={styles.closeBtn}
              hitSlop={8}
              accessibilityLabel="Close original PDF viewer"
            >
              <Icon name="close" size={16} color={theme.colors.text} />
            </Pressable>
          </View>

          {/* Controls */}
          {viewerState.status === 'ready' ? (
            <View style={styles.toolbar}>
              <View style={styles.navCluster}>
                <Pressable
                  onPress={() => setPageNumber((p) => Math.max(1, p - 1))}
                  disabled={pageNumber <= 1}
                  style={[styles.toolBtn, pageNumber <= 1 && styles.toolBtnDisabled]}
                  accessibilityLabel="Previous PDF page"
                >
                  <Icon name="back" size={14} color={theme.colors.text} />
                </Pressable>
                <Text style={styles.pageLabel}>
                  P. {pageNumber} / {totalPages}
                </Text>
                <Pressable
                  onPress={() => setPageNumber((p) => Math.min(totalPages, p + 1))}
                  disabled={pageNumber >= totalPages}
                  style={[styles.toolBtn, pageNumber >= totalPages && styles.toolBtnDisabled]}
                  accessibilityLabel="Next PDF page"
                >
                  <View style={styles.flipX}>
                    <Icon name="back" size={14} color={theme.colors.text} />
                  </View>
                </Pressable>
              </View>

              <View style={styles.zoomCluster}>
                {ZOOM_PRESETS.map((preset) => {
                  const active = zoom === preset;
                  return (
                    <Pressable
                      key={preset}
                      onPress={() => setZoom(preset)}
                      style={[styles.zoomChip, active && styles.zoomChipActive]}
                    >
                      <Text style={[styles.zoomText, active && styles.zoomTextActive]}>
                        {preset}×
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          {/* Viewport */}
          <View style={styles.stage}>
            {viewerState.status === 'loading' ? (
              <Text style={styles.stateText}>Loading original page…</Text>
            ) : viewerState.status === 'missing' ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyTitle}>No original PDF cached</Text>
                <Text style={styles.stateText}>
                  Starter decks, PDFs over 25 MB, or cleared original caches do not have local PDF bytes stored.
                  Re-import the PDF on Convert to inspect original pages.
                </Text>
                <Pressable
                  onPress={() => {
                    onClose();
                    onOpenJump();
                  }}
                  style={styles.primaryBtn}
                >
                  <Text style={styles.primaryBtnText}>Open slide grid</Text>
                </Pressable>
              </View>
            ) : viewerState.status === 'error' ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyTitle}>Could not open PDF</Text>
                <Text style={styles.stateText}>{viewerState.message}</Text>
              </View>
            ) : (
              <div
                style={{
                  width: '100%',
                  height: '100%',
                  overflow: 'auto',
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: zoom === 1 ? 'center' : 'flex-start',
                  padding: 16,
                  boxSizing: 'border-box',
                }}
              >
                <canvas
                  ref={canvasRef}
                  style={{
                    backgroundColor: '#FFFFFF',
                    borderRadius: 6,
                    boxShadow: '0 2px 12px rgba(0,0,0,0.18)',
                    display: 'block',
                    maxWidth: zoom === 1 ? '100%' : 'none',
                    height: zoom === 1 ? 'auto' : undefined,
                  }}
                />
              </div>
            )}

            {viewerState.status === 'ready' && isRendering ? (
              <View style={styles.renderBadge} pointerEvents="none">
                <Text style={styles.renderBadgeText}>Rendering…</Text>
              </View>
            ) : null}

            {renderError ? (
              <View style={styles.renderErrorBadge}>
                <Text style={styles.renderBadgeText}>{renderError}</Text>
              </View>
            ) : null}
          </View>

          {/* Footer */}
          {viewerState.status === 'ready' ? (
            <View style={styles.footer}>
              <Text style={styles.footerHint}>← / → pages · Esc close · 2048px cap</Text>
              {pageNumber !== anchorPageNumber ? (
                <Pressable
                  onPress={() => setPageNumber(anchorPageNumber)}
                  style={styles.anchorBtn}
                >
                  <Text style={styles.anchorBtnText}>
                    Back to P.{anchorPageNumber}
                  </Text>
                </Pressable>
              ) : (
                <Pressable
                  onPress={() => {
                    onClose();
                    onOpenJump();
                  }}
                  style={styles.anchorBtn}
                >
                  <Text style={styles.anchorBtnText}>Slide grid</Text>
                </Pressable>
              )}
            </View>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create((theme) => ({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.58)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  dialog: {
    width: '100%',
    maxWidth: 820,
    height: '88%',
    backgroundColor: theme.colors.glassCardStrong,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    borderRadius: theme.radius.xl,
    overflow: 'hidden',
    flexDirection: 'column',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.glassBorder,
  },
  headerText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  subLabel: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 12,
    fontWeight: '500',
  },
  title: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 15,
    fontWeight: '600',
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.surfaceVariant,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 10,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.surfaceVariant,
  },
  navCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  toolBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.surfaceVariant,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolBtnDisabled: {
    opacity: 0.35,
  },
  flipX: {
    transform: [{ scaleX: -1 }],
  },
  pageLabel: {
    fontFamily: theme.fonts.mono,
    color: theme.colors.text,
    fontSize: 12,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
    minWidth: 72,
    textAlign: 'center',
  },
  zoomCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  zoomChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: theme.radius.full,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.surfaceVariant,
  },
  zoomChipActive: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  zoomText: {
    fontFamily: theme.fonts.mono,
    color: theme.colors.text,
    fontSize: 11,
    fontWeight: '500',
  },
  zoomTextActive: {
    color: theme.colors.onPrimary,
  },
  stage: {
    flex: 1,
    minHeight: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.surfaceContainer,
    position: 'relative',
  },
  emptyBox: {
    maxWidth: 360,
    padding: 24,
    alignItems: 'center',
    gap: 12,
  },
  emptyTitle: {
    fontFamily: theme.fonts.display,
    color: theme.colors.text,
    fontSize: 24,
    textAlign: 'center',
  },
  stateText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.textSecondary,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  primaryBtn: {
    marginTop: 4,
    backgroundColor: theme.colors.primary,
    borderRadius: theme.radius.full,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  primaryBtnText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.onPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
  renderBadge: {
    position: 'absolute',
    top: 12,
    right: 12,
    backgroundColor: theme.colors.primary,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: theme.radius.full,
  },
  renderErrorBadge: {
    position: 'absolute',
    bottom: 12,
    left: 12,
    right: 12,
    backgroundColor: theme.colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: theme.radius.DEFAULT,
  },
  renderBadgeText: {
    fontFamily: theme.fonts.mono,
    color: theme.colors.onPrimary,
    fontSize: 11,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.glassHeader,
  },
  footerHint: {
    fontFamily: theme.fonts.mono,
    color: theme.colors.textSecondary,
    fontSize: 11,
  },
  anchorBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: theme.radius.full,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
  },
  anchorBtnText: {
    fontFamily: theme.fonts.body,
    color: theme.colors.text,
    fontSize: 12,
    fontWeight: '600',
  },
}));
