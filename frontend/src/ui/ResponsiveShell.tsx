import React from 'react';
import { View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StyleSheet } from 'react-native-unistyles';
import type { AppTab } from './BottomNav';
import { DesktopSidebar } from './DesktopSidebar';

export const DESKTOP_BREAKPOINT = 960;
export const TABLET_BREAKPOINT = 640;

interface ResponsiveShellProps {
  children: React.ReactNode;
  activeNav?: AppTab | 'settings';
  /** `stage` keeps vertical reading centered; `workspace` uses full desktop width. */
  variant?: 'stage' | 'workspace';
}

/**
 * True multi-breakpoint app shell:
 * - Phone (< 640px): edge-to-edge full-bleed column + bottom tabs
 * - Tablet (640–959px): centered spacious column + bottom tabs
 * - Desktop (>= 960px): full-viewport 2-pane layout (240px sidebar + fluid workspace)
 */
export function ResponsiveShell({
  children,
  activeNav,
  variant = 'workspace',
}: ResponsiveShellProps) {
  const { width } = useWindowDimensions();
  const isDesktop = width >= DESKTOP_BREAKPOINT;

  if (isDesktop) {
    return (
      <SafeAreaView style={styles.desktopRoot} edges={['top', 'bottom']}>
        <DesktopSidebar active={activeNav} />
        <View style={styles.desktopMain}>
          <View
            style={[
              styles.desktopContent,
              variant === 'stage' ? styles.stageMax : styles.workspaceMax,
            ]}
          >
            {children}
          </View>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.mobileRoot} edges={['top', 'bottom']}>
      <View
        style={[
          styles.mobileInner,
          width >= TABLET_BREAKPOINT &&
            (variant === 'stage' ? styles.tabletStage : styles.tabletWorkspace),
        ]}
      >
        {children}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create((theme) => ({
  desktopRoot: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: theme.colors.canvas,
  },
  desktopMain: {
    flex: 1,
    minWidth: 0,
    backgroundColor: theme.colors.canvas,
    alignItems: 'center',
  },
  desktopContent: {
    flex: 1,
    width: '100%',
    minWidth: 0,
    backgroundColor: theme.colors.canvas,
  },
  stageMax: {
    maxWidth: 720,
  },
  workspaceMax: {
    maxWidth: 1120,
  },
  mobileRoot: {
    flex: 1,
    backgroundColor: theme.colors.canvas,
    alignItems: 'center',
  },
  mobileInner: {
    flex: 1,
    width: '100%',
    minWidth: 0,
    overflow: 'hidden',
    backgroundColor: theme.colors.canvas,
  },
  tabletStage: {
    maxWidth: 560,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderLeftColor: theme.colors.outlineVariant,
    borderRightColor: theme.colors.outlineVariant,
  },
  tabletWorkspace: {
    maxWidth: 800,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderLeftColor: theme.colors.outlineVariant,
    borderRightColor: theme.colors.outlineVariant,
  },
}));
