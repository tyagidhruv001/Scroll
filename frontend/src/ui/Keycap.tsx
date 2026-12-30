import React, { memo } from 'react';
import { Text, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';

export const Keycap = memo(function Keycap({ children }: { children: string }) {
  return (
    <View style={styles.cap}>
      <Text style={styles.text}>{children}</Text>
    </View>
  );
});

const styles = StyleSheet.create((theme) => ({
  cap: {
    minWidth: 20,
    height: 20,
    paddingHorizontal: 5,
    borderRadius: 5,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.surfaceVariant,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { fontFamily: theme.fonts.mono, color: theme.colors.textSecondary, fontSize: 10, lineHeight: 12, fontWeight: '500' },
}));