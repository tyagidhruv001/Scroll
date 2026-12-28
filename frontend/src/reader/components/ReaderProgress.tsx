import React, { memo } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';

export const PROGRESS_SEGMENTS = 7;

export interface ReaderProgressProps {
  activeIndex: number;
  totalCount: number;
  isWideHeader: boolean;
}

/**
 * 7-segment story/reel progress indicator matching the Stitch Scroll Reader
 * converted strictly to monochrome Black & White glass.
 */
export const ReaderProgress = memo(function ReaderProgress({
  activeIndex,
  totalCount,
  isWideHeader,
}: ReaderProgressProps) {
  const activeSeg =
    totalCount > 0
      ? Math.min(PROGRESS_SEGMENTS - 1, Math.floor((activeIndex / Math.max(1, totalCount)) * PROGRESS_SEGMENTS))
      : -1;

  return (
    <View
      style={[styles.wrap, isWideHeader && styles.wrapWide]}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: Math.max(1, totalCount), now: totalCount > 0 ? activeIndex + 1 : 0 }}
    >
      {Array.from({ length: PROGRESS_SEGMENTS }).map((_, idx) => {
        const isDone = idx < activeSeg;
        const isCurrent = idx === activeSeg;
        return (
          <View
            key={idx}
            style={[
              styles.seg,
              isDone && styles.segDone,
              isCurrent && styles.segCurrent,
            ]}
          />
        );
      })}
    </View>
  );
});

const styles = StyleSheet.create((theme) => ({
  wrap: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 2,
    gap: 5,
    backgroundColor: 'transparent',
  },
  wrapWide: {
    paddingHorizontal: 24,
  },
  seg: {
    flex: 1,
    height: 3.5,
    borderRadius: 9999,
    backgroundColor: theme.colors.surfaceContainerHigh,
  },
  segDone: {
    backgroundColor: theme.colors.textSecondary,
  },
  segCurrent: {
    backgroundColor: theme.colors.primary,
  },
}));