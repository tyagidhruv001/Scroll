import React, { memo } from 'react';
import { Text, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';

interface KeycapProps {
  children: string;
}

/**
 * Crisp monochrome keycap badge used for desktop reader shortcuts.
 */
export const Keycap = memo(function Keycap({ children }: KeycapProps) {
  return (
    <View style={styles.cap}>
      <Text style={styles.text}>{children}</Text>
    </View>
  );
});

const styles = StyleSheet.create((theme) => ({
  cap: {
    minWidth: 22,
    height: 20,
    paddingHorizontal: 5,
    borderRadius: 5,
    borderWidth: 1,
    borderColor: theme.colors.outlineVariant,
    backgroundColor: theme.colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: {
    fontFamily: theme.fonts.mono,
    color: theme.colors.textSecondary,
    fontSize: 10,
    lineHeight: 12,
    fontWeight: '500',
  },
}));
