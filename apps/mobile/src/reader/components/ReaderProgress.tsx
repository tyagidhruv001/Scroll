import React, { memo } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';

export const PROGRESS_SEGMENTS = 6;

export interface ReaderProgressProps {
  activeIndex: number;
  totalCount: number;
  isWideHeader: boolean;
}

export const ReaderProgress = memo(function ReaderProgress({
  activeIndex,
  totalCount,
  isWideHeader,
}: ReaderProgressProps) {
  const filledSegments =
    totalCount > 0
      ? Math.max(1, Math.round(((activeIndex + 1) / totalCount) * PROGRESS_SEGMENTS))
      : 0;

  return (
    <View style={[styles.progressWrap, isWideHeader && styles.progressWidePad]}>
      {Array.from({ length: PROGRESS_SEGMENTS }).map((_, idx) => (
        <View
          key={idx}
          style={[
            styles.progressSeg,
            idx < filledSegments && styles.progressSegActive,
          ]}
        />
      ))}
    </View>
  );
});

const styles = StyleSheet.create((theme) => ({
  progressWrap: {
    flexDirection: 'row',
    paddingHorizontal: 12,
    paddingTop: 4,
    paddingBottom: 0,
    gap: 3,
    backgroundColor: theme.colors.canvas,
  },
  progressWidePad: {
    paddingHorizontal: 24,
  },
  progressSeg: {
    flex: 1,
    height: 2,
    borderRadius: 2,
    backgroundColor: theme.colors.surfaceContainer,
  },
  progressSegActive: {
    backgroundColor: theme.colors.primary,
  },
}));
