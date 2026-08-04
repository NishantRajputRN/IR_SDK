import { StyleSheet, Text, View } from 'react-native';
import type { Alignment } from '../hooks/useAlignment';
import type { CaptureOrientation } from '../types/audit';

const ARROWS: Record<string, string> = {
  'left-up': '↖',
  'left-steady': '←',
  'left-down': '↙',
  'steady-up': '↑',
  'steady-steady': '✓',
  'steady-down': '↓',
  'right-up': '↗',
  'right-steady': '→',
  'right-down': '↘',
};

export function CameraOverlay({
  alignment,
  orientation,
}: {
  alignment: Alignment;
  orientation: CaptureOrientation;
}) {
  const guide =
    ARROWS[`${alignment.horizontalGuidance}-${alignment.verticalGuidance}`] ??
    '✓';

  // In portrait, the device X axis (pitch) is left/right and Y axis (roll) is up/down.
  // These axes rotate by 90° for landscape capture.
  // const horizontalError = orientation === 'portrait' ? alignment.pitch : alignment.roll;
  // const verticalError = orientation === 'portrait' ? alignment.roll : -alignment.pitch;
  const horizontalError =
    orientation === 'portrait' ? alignment.pitch : -alignment.pitch;
  const verticalError =
    orientation === 'portrait' ? -alignment.pitch : alignment.pitch;

  // Use the same aligned flags the hook already computed, so overlay and
  // instruction text can never disagree with each other.
  const horizontalAligned = alignment.horizontalAligned;
  const verticalAligned = alignment.verticalAligned;

  const horizontalOffset = Math.max(-105, Math.min(105, horizontalError * 11));
  const verticalOffset = Math.max(-115, Math.min(115, verticalError * 11));

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <View style={styles.grid}>
        <View style={[styles.v, { left: '33.33%' }]} />
        <View style={[styles.v, { left: '66.66%' }]} />
        <View style={[styles.h, { top: '33.33%' }]} />
        <View style={[styles.h, { top: '66.66%' }]} />
      </View>
      <View style={styles.horizontal}>
        <View
          style={[
            styles.dot,
            horizontalAligned ? styles.green : styles.red,
            { transform: [{ translateX: horizontalOffset }] },
          ]}
        />
      </View>
      <View style={styles.vertical}>
        <View
          style={[
            styles.dot,
            verticalAligned ? styles.green : styles.red,
            { transform: [{ translateY: verticalOffset }] },
          ]}
        />
      </View>
      <View style={styles.center}>
        <Text style={styles.guide}>{guide}</Text>
        <View
          style={[
            styles.focus,
            horizontalAligned && verticalAligned && styles.focusAligned,
          ]}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { ...StyleSheet.absoluteFill },
  v: {
    position: 'absolute',
    width: 1,
    top: 0,
    bottom: 0,
    backgroundColor: 'rgba(255,255,255,.36)',
  },
  h: {
    position: 'absolute',
    height: 1,
    left: 0,
    right: 0,
    backgroundColor: 'rgba(255,255,255,.36)',
  },
  horizontal: {
    position: 'absolute',
    left: '14%',
    right: '14%',
    top: 55,
    height: 5,
    borderRadius: 4,
    backgroundColor: 'rgba(255,255,255,.65)',
    alignItems: 'center',
  },
  vertical: {
    position: 'absolute',
    width: 5,
    top: '31%',
    bottom: '26%',
    right: 45,
    borderRadius: 4,
    backgroundColor: 'rgba(255,255,255,.65)',
    justifyContent: 'center',
  },
  dot: { height: 29, width: 29, borderRadius: 15, alignSelf: 'center' },
  red: { backgroundColor: '#f20b15' },
  green: { backgroundColor: '#00e84a' },
  center: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '45%',
    alignItems: 'center',
  },
  guide: { fontSize: 60, color: '#fff', fontWeight: '300' },
  focus: {
    height: 16,
    width: 16,
    borderRadius: 8,
    backgroundColor: '#f20b15',
    marginTop: 10,
  },
  focusAligned: { backgroundColor: '#00e84a' },
});
