import React, { memo } from 'react';
import { View } from 'react-native';

export type IconName =
  | 'reels'
  | 'library'
  | 'convert'
  | 'saved'
  | 'book'
  | 'plus'
  | 'heart'
  | 'bookmark'
  | 'note'
  | 'pdf'
  | 'share'
  | 'play'
  | 'pause'
  | 'grid'
  | 'settings'
  | 'search'
  | 'back'
  | 'close'
  | 'up'
  | 'down'
  | 'quote'
  | 'sun'
  | 'moon';

interface IconProps {
  name: IconName;
  size?: number;
  color: string;
  filled?: boolean;
}

/**
 * Zero-dependency geometric line icons drawn with pure RN Views.
 * Zero font loading flash, zero SVG parsing, crisp at every DPI.
 */
export const Icon = memo(function Icon({
  name,
  size = 20,
  color,
  filled = false,
}: IconProps) {
  const s = size;
  const stroke = Math.max(1.5, Number((s / 13).toFixed(1)));

  switch (name) {
    case 'reels':
      return (
        <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 2 }}>
          <View style={{ width: stroke, height: s * 0.56, backgroundColor: color, borderRadius: 1 }} />
          <View
            style={{
              width: s * 0.54,
              height: s * 0.78,
              borderWidth: stroke,
              borderColor: color,
              backgroundColor: filled ? color : 'transparent',
              borderRadius: 2,
            }}
          />
          <View style={{ width: stroke, height: s * 0.56, backgroundColor: color, borderRadius: 1 }} />
        </View>
      );

    case 'book':
    case 'library':
      return (
        <View style={{ width: s, height: s, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}>
          <View
            style={{
              width: s * 0.42,
              height: s * 0.68,
              borderWidth: stroke,
              borderColor: color,
              backgroundColor: filled ? color : 'transparent',
              borderTopLeftRadius: 3,
              borderBottomLeftRadius: 1,
              marginRight: -stroke / 2,
            }}
          />
          <View
            style={{
              width: s * 0.42,
              height: s * 0.68,
              borderWidth: stroke,
              borderColor: color,
              backgroundColor: filled ? color : 'transparent',
              borderTopRightRadius: 3,
              borderBottomRightRadius: 1,
              marginLeft: -stroke / 2,
            }}
          />
        </View>
      );

    case 'convert':
      return (
        <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
          <View
            style={{
              width: s * 0.68,
              height: s * 0.82,
              borderWidth: stroke,
              borderColor: color,
              backgroundColor: filled ? color : 'transparent',
              borderRadius: 2,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {!filled ? (
              <View style={{ alignItems: 'center', justifyContent: 'center' }}>
                <View style={{ width: s * 0.24, height: s * 0.24, borderTopWidth: stroke, borderLeftWidth: stroke, borderColor: color, transform: [{ rotate: '45deg' }, { translateY: 2 }] }} />
                <View style={{ width: stroke, height: s * 0.3, backgroundColor: color, marginTop: -s * 0.16 }} />
              </View>
            ) : null}
          </View>
        </View>
      );

    case 'saved':
      return (
        <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
          <View
            style={{
              position: 'absolute',
              width: s * 0.52,
              height: s * 0.68,
              borderTopWidth: stroke,
              borderRightWidth: stroke,
              borderColor: color,
              transform: [{ translateX: 2.5 }, { translateY: -2.5 }],
              borderTopRightRadius: 2,
            }}
          />
          <View
            style={{
              width: s * 0.5,
              height: s * 0.68,
              borderWidth: stroke,
              borderColor: color,
              backgroundColor: filled ? color : 'transparent',
              borderTopLeftRadius: 2,
              borderTopRightRadius: 2,
              transform: [{ translateX: -2 }, { translateY: 2 }],
            }}
          />
        </View>
      );

    case 'plus':
      return (
        <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ position: 'absolute', width: s * 0.64, height: stroke, backgroundColor: color, borderRadius: 1 }} />
          <View style={{ position: 'absolute', width: stroke, height: s * 0.64, backgroundColor: color, borderRadius: 1 }} />
        </View>
      );

    case 'heart':
      // Crisp symmetric heart built from two circular lobes + rotated diamond base
      return (
        <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ width: s * 0.78, height: s * 0.72, alignItems: 'center', justifyContent: 'center' }}>
            {filled ? (
              <>
                <View
                  style={{
                    position: 'absolute',
                    left: s * 0.04,
                    top: s * 0.04,
                    width: s * 0.38,
                    height: s * 0.38,
                    borderRadius: s,
                    backgroundColor: color,
                  }}
                />
                <View
                  style={{
                    position: 'absolute',
                    right: s * 0.04,
                    top: s * 0.04,
                    width: s * 0.38,
                    height: s * 0.38,
                    borderRadius: s,
                    backgroundColor: color,
                  }}
                />
                <View
                  style={{
                    position: 'absolute',
                    bottom: s * 0.06,
                    width: s * 0.48,
                    height: s * 0.48,
                    backgroundColor: color,
                    transform: [{ rotate: '45deg' }],
                    borderBottomRightRadius: 2,
                  }}
                />
              </>
            ) : (
              <View
                style={{
                  width: s * 0.56,
                  height: s * 0.56,
                  borderLeftWidth: stroke,
                  borderBottomWidth: stroke,
                  borderColor: color,
                  transform: [{ rotate: '-45deg' }, { translateY: s * 0.04 }],
                  borderBottomLeftRadius: 2,
                }}
              >
                <View
                  style={{
                    position: 'absolute',
                    top: -s * 0.29,
                    left: -stroke,
                    width: s * 0.56 + stroke,
                    height: s * 0.34,
                    borderTopWidth: stroke,
                    borderLeftWidth: stroke,
                    borderRightWidth: stroke,
                    borderColor: color,
                    borderTopLeftRadius: s,
                    borderTopRightRadius: s,
                  }}
                />
                <View
                  style={{
                    position: 'absolute',
                    right: -s * 0.29,
                    bottom: -stroke,
                    width: s * 0.34,
                    height: s * 0.56 + stroke,
                    borderTopWidth: stroke,
                    borderRightWidth: stroke,
                    borderBottomWidth: stroke,
                    borderColor: color,
                    borderTopRightRadius: s,
                    borderBottomRightRadius: s,
                  }}
                />
              </View>
            )}
          </View>
        </View>
      );

    case 'bookmark':
      return (
        <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
          <View
            style={{
              width: s * 0.62,
              height: s * 0.78,
              borderWidth: stroke,
              borderColor: color,
              backgroundColor: filled ? color : 'transparent',
              borderTopLeftRadius: 2,
              borderTopRightRadius: 2,
              overflow: 'hidden',
              alignItems: 'center',
              justifyContent: 'flex-end',
            }}
          >
            {!filled ? (
              <View
                style={{
                  width: s * 0.44,
                  height: s * 0.44,
                  borderTopWidth: stroke,
                  borderLeftWidth: stroke,
                  borderColor: color,
                  transform: [{ translateY: s * 0.24 }, { rotate: '45deg' }],
                }}
              />
            ) : null}
          </View>
        </View>
      );

    case 'note':
      return (
        <View
          style={{
            width: s * 0.72,
            height: s * 0.72,
            borderWidth: stroke,
            borderColor: color,
            borderRadius: 3,
            paddingHorizontal: 3,
            justifyContent: 'center',
            gap: 2.5,
            backgroundColor: filled ? color : 'transparent',
          }}
        >
          {!filled ? (
            <>
              <View style={{ height: stroke, backgroundColor: color, width: '100%', borderRadius: 1 }} />
              <View style={{ height: stroke, backgroundColor: color, width: '65%', borderRadius: 1 }} />
            </>
          ) : null}
        </View>
      );

    case 'pdf':
      return (
        <View
          style={{
            width: s * 0.66,
            height: s * 0.82,
            borderWidth: stroke,
            borderColor: color,
            borderRadius: 2,
            borderTopRightRadius: 6,
            paddingHorizontal: 3,
            paddingTop: 3,
            justifyContent: 'center',
            gap: 2,
          }}
        >
          <View
            style={{
              position: 'absolute',
              top: -stroke,
              right: -stroke,
              width: s * 0.24,
              height: s * 0.24,
              borderLeftWidth: stroke,
              borderBottomWidth: stroke,
              borderColor: color,
            }}
          />
          <View style={{ height: stroke, backgroundColor: color, width: '72%', borderRadius: 1 }} />
          <View style={{ height: stroke, backgroundColor: color, width: '100%', borderRadius: 1 }} />
          <View style={{ height: stroke, backgroundColor: color, width: '84%', borderRadius: 1 }} />
        </View>
      );

    case 'share':
      return (
        <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
          <View
            style={{
              width: s * 0.3,
              height: s * 0.3,
              borderTopWidth: stroke,
              borderRightWidth: stroke,
              borderColor: color,
              transform: [{ rotate: '-45deg' }, { translateY: 2 }],
            }}
          />
          <View style={{ width: stroke, height: s * 0.42, backgroundColor: color, marginTop: -s * 0.19 }} />
          <View
            style={{
              width: s * 0.66,
              height: s * 0.26,
              borderBottomWidth: stroke,
              borderLeftWidth: stroke,
              borderRightWidth: stroke,
              borderColor: color,
              marginTop: -2,
              borderBottomLeftRadius: 2,
              borderBottomRightRadius: 2,
            }}
          />
        </View>
      );

    case 'play':
      return (
        <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
          <View
            style={{
              width: 0,
              height: 0,
              marginLeft: 2,
              borderTopWidth: s * 0.28,
              borderBottomWidth: s * 0.28,
              borderLeftWidth: s * 0.44,
              borderTopColor: 'transparent',
              borderBottomColor: 'transparent',
              borderLeftColor: color,
            }}
          />
        </View>
      );

    case 'pause':
      return (
        <View style={{ width: s, height: s, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: s * 0.16 }}>
          <View style={{ width: s * 0.16, height: s * 0.56, backgroundColor: color, borderRadius: 1 }} />
          <View style={{ width: s * 0.16, height: s * 0.56, backgroundColor: color, borderRadius: 1 }} />
        </View>
      );

    case 'grid':
      return (
        <View style={{ width: s, height: s, justifyContent: 'center', alignItems: 'center', gap: 2.5 }}>
          {[0, 1].map((row) => (
            <View key={row} style={{ flexDirection: 'row', gap: 2.5 }}>
              {[0, 1].map((col) => (
                <View
                  key={col}
                  style={{
                    width: s * 0.28,
                    height: s * 0.28,
                    borderWidth: stroke,
                    borderColor: color,
                    backgroundColor: filled ? color : 'transparent',
                    borderRadius: 1,
                  }}
                />
              ))}
            </View>
          ))}
        </View>
      );

    case 'settings':
      return (
        <View style={{ width: s, height: s, justifyContent: 'center', alignItems: 'center', gap: 3 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', width: s * 0.84 }}>
            <View style={{ flex: 1, height: stroke, backgroundColor: color }} />
            <View style={{ width: s * 0.24, height: s * 0.24, borderRadius: s, borderWidth: stroke, borderColor: color }} />
            <View style={{ width: s * 0.14, height: stroke, backgroundColor: color }} />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', width: s * 0.84 }}>
            <View style={{ width: s * 0.14, height: stroke, backgroundColor: color }} />
            <View style={{ width: s * 0.24, height: s * 0.24, borderRadius: s, borderWidth: stroke, borderColor: color }} />
            <View style={{ flex: 1, height: stroke, backgroundColor: color }} />
          </View>
        </View>
      );

    case 'search':
      return (
        <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
          <View
            style={{
              width: s * 0.56,
              height: s * 0.56,
              borderRadius: s,
              borderWidth: stroke,
              borderColor: color,
              transform: [{ translateX: -2 }, { translateY: -2 }],
            }}
          />
          <View
            style={{
              position: 'absolute',
              right: 2,
              bottom: 3,
              width: s * 0.28,
              height: stroke,
              backgroundColor: color,
              transform: [{ rotate: '45deg' }],
            }}
          />
        </View>
      );

    case 'back':
      return (
        <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
          <View
            style={{
              width: s * 0.4,
              height: s * 0.4,
              borderLeftWidth: stroke,
              borderBottomWidth: stroke,
              borderColor: color,
              transform: [{ rotate: '45deg' }, { translateX: 2 }],
            }}
          />
        </View>
      );

    case 'up':
      return (
        <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
          <View
            style={{
              width: s * 0.4,
              height: s * 0.4,
              borderTopWidth: stroke,
              borderLeftWidth: stroke,
              borderColor: color,
              transform: [{ rotate: '45deg' }, { translateY: 2 }],
            }}
          />
        </View>
      );

    case 'down':
      return (
        <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
          <View
            style={{
              width: s * 0.4,
              height: s * 0.4,
              borderBottomWidth: stroke,
              borderRightWidth: stroke,
              borderColor: color,
              transform: [{ rotate: '45deg' }, { translateY: -2 }],
            }}
          />
        </View>
      );

    case 'close':
      return (
        <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ position: 'absolute', width: s * 0.68, height: stroke, backgroundColor: color, transform: [{ rotate: '45deg' }] }} />
          <View style={{ position: 'absolute', width: s * 0.68, height: stroke, backgroundColor: color, transform: [{ rotate: '-45deg' }] }} />
        </View>
      );

    case 'quote':
      return (
        <View style={{ width: s, height: s, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3 }}>
          <View style={{ width: s * 0.22, height: s * 0.44, borderTopLeftRadius: 2, borderTopRightRadius: 2, borderBottomRightRadius: 4, backgroundColor: color }} />
          <View style={{ width: s * 0.22, height: s * 0.44, borderTopLeftRadius: 2, borderTopRightRadius: 2, borderBottomRightRadius: 4, backgroundColor: color }} />
        </View>
      );

    case 'sun':
      return (
        <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
          <View
            style={{
              width: s * 0.42,
              height: s * 0.42,
              borderRadius: s,
              borderWidth: stroke,
              borderColor: color,
            }}
          />
          {[0, 45, 90, 135].map((deg) => (
            <View
              key={deg}
              style={{
                position: 'absolute',
                width: s * 0.86,
                height: stroke,
                transform: [{ rotate: `${deg}deg` }],
                flexDirection: 'row',
                justifyContent: 'space-between',
              }}
            >
              <View style={{ width: 2, height: stroke, backgroundColor: color, borderRadius: 1 }} />
              <View style={{ width: 2, height: stroke, backgroundColor: color, borderRadius: 1 }} />
            </View>
          ))}
        </View>
      );

    case 'moon':
      return (
        <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
          <View
            style={{
              width: s * 0.62,
              height: s * 0.62,
              borderRadius: s,
              borderWidth: stroke,
              borderColor: color,
              borderRightColor: 'transparent',
              transform: [{ rotate: '-30deg' }],
            }}
          />
        </View>
      );
  }
});
