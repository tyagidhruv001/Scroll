import { Platform, type ViewStyle } from 'react-native';

/**
 * Returns cross-platform frosted glass surface properties.
 * Web gets real `backdropFilter` blur + specular hairline inset shadow;
 * native falls back cleanly to crisp translucent monochrome rgba layers.
 */
export function glassSurface(
  isDark: boolean,
  strength: 'subtle' | 'card' | 'bar' | 'modal' = 'card',
): ViewStyle {
  if (Platform.OS !== 'web') {
    return {};
  }
  const blur =
    strength === 'modal'
      ? '28px'
      : strength === 'bar'
        ? '22px'
        : strength === 'card'
          ? '18px'
          : '10px';
  const topSheen = isDark ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.92)';
  const drop = isDark ? 'rgba(0,0,0,0.42)' : 'rgba(0,0,0,0.06)';
  const shadow =
    strength === 'modal'
      ? `inset 0 1px 0 ${topSheen}, 0 20px 56px ${drop}`
      : strength === 'bar'
        ? `inset 0 1px 0 ${topSheen}`
        : `inset 0 1px 0 ${topSheen}, 0 8px 28px ${drop}`;

  return {
    backdropFilter: `blur(${blur}) saturate(120%)`,
    WebkitBackdropFilter: `blur(${blur}) saturate(120%)`,
    boxShadow: shadow,
  } as ViewStyle;
}