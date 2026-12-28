import React from 'react';
import { Platform, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StyleSheet } from 'react-native-unistyles';
import type { AppTab } from './BottomNav';
import { DesktopSidebar } from './DesktopSidebar';

export const DESKTOP_BREAKPOINT = 960;
export const TABLET_BREAKPOINT = 640;

interface ResponsiveShellProps {
  children: React.ReactNode;
  activeNav?: AppTab;
  variant?: 'stage' | 'workspace';
}

/**
 * Monochrome frosted-glass multi-breakpoint shell:
 * Web root stays transparent so the ambient achromatic mesh refracts through glass cards.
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
      <SafeAreaView
        style={[styles.desktopRoot, Platform.OS === 'web' && styles.webTransparent]}
        edges={['top', 'bottom']}
      >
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
    <SafeAreaView
      style={[styles.mobileRoot, Platform.OS === 'web' && styles.webTransparent]}
      edges={['top', 'bottom']}
    >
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
  webTransparent: {
    backgroundColor: 'transparent',
  },
  desktopRoot: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: theme.colors.canvas,
  },
  desktopMain: {
    flex: 1,
    minWidth: 0,
    backgroundColor: 'transparent',
    alignItems: 'center',
  },
  desktopContent: {
    flex: 1,
    width: '100%',
    minWidth: 0,
    backgroundColor: 'transparent',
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
    backgroundColor: 'transparent',
  },
  tabletStage: {
    maxWidth: 540,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderLeftColor: theme.colors.glassBorder,
    borderRightColor: theme.colors.glassBorder,
  },
  tabletWorkspace: {
    maxWidth: 800,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderLeftColor: theme.colors.glassBorder,
    borderRightColor: theme.colors.glassBorder,
  },
}));