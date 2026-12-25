import React from 'react';
import { View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StyleSheet } from 'react-native-unistyles';

interface ResponsiveShellProps {
  children: React.ReactNode;
  /** Desktop max column width: 420 for vertical Reels stage, 560 for lists/forms. */
  maxWidth?: number;
}

/**
 * Responsive frame: full-bleed edge-to-edge on phones (< maxWidth + 40),
 * centered editorial column with subtle side hairlines on tablets & desktop web.
 */
export function ResponsiveShell({
  children,
  maxWidth = 420,
}: ResponsiveShellProps) {
  const { width } = useWindowDimensions();
  const isFramed = width >= maxWidth + 24;

  return (
    <SafeAreaView style={styles.outer} edges={['top', 'bottom']}>
      <View
        style={[
          styles.inner,
          { maxWidth },
          isFramed && styles.framed,
        ]}
      >
        {children}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create((theme) => ({
  outer: {
    flex: 1,
    backgroundColor: theme.colors.canvas,
    alignItems: 'center',
  },
  inner: {
    flex: 1,
    width: '100%',
    backgroundColor: theme.colors.canvas,
  },
  framed: {
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderLeftColor: theme.colors.outlineVariant,
    borderRightColor: theme.colors.outlineVariant,
  },
}));
