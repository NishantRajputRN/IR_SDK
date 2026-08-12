import { StyleSheet, View } from 'react-native';
import type { Alignment } from '../hooks/useAlignment';
import type { CaptureOrientation } from '../types/audit';

export function CameraOverlay({
  alignment,
  orientation,
}: {
  alignment: Alignment;
  orientation: CaptureOrientation;
}) {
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

  // Keep the dot centres inside their bordered tracks. The old limits
  // (105/115) were larger than the rendered portrait controls, so larger tilt
  // values moved both dots outside the white capsules.
  const horizontalOffset = Math.max(-38, Math.min(38, horizontalError * 4));
  const verticalOffset = Math.max(-62, Math.min(62, verticalError * 7));

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <View style={styles.grid}>
        <View style={[styles.v, styles.firstVertical]} />
        <View style={[styles.v, styles.secondVertical]} />
        <View style={[styles.h, styles.firstHorizontal]} />
        <View style={[styles.h, styles.secondHorizontal]} />
      </View>
      <View style={styles.horizontal}>
        <View style={styles.horizontalTrack} />
        <View
          style={[
            styles.dot,
            horizontalAligned ? styles.green : styles.red,
            { transform: [{ translateX: horizontalOffset }] },
          ]}
        />
      </View>
      <View style={styles.vertical}>
        <View style={styles.verticalTrack} />
        <View
          style={[
            styles.dot,
            verticalAligned ? styles.green : styles.red,
            { transform: [{ translateY: verticalOffset }] },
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
    backgroundColor: 'rgba(255,255,255,.75)',
  },
  h: {
    position: 'absolute',
    height: 1,
    left: 0,
    right: 0,
    backgroundColor: 'rgba(255,255,255,.75)',
  },
  firstVertical: { left: '33.33%' },
  secondVertical: { left: '66.66%' },
  firstHorizontal: { top: '33.33%' },
  secondHorizontal: { top: '66.66%' },
  horizontal: {
    position: 'absolute',
    left: '36%',
    right: '36%',
    bottom: 34,
    height: 24,
    borderRadius: 12,
    borderWidth: 3,
    borderColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  horizontalTrack: {
    position: 'absolute',
    left: 5,
    right: 5,
    height: 2,
    backgroundColor: '#fff',
  },
  vertical: {
    position: 'absolute',
    width: 24,
    height: 150,
    top: '38%',
    left: 42,
    borderRadius: 12,
    borderWidth: 3,
    borderColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  verticalTrack: {
    position: 'absolute',
    top: 5,
    bottom: 5,
    width: 2,
    backgroundColor: '#fff',
  },
  dot: { height: 10, width: 10, borderRadius: 5, alignSelf: 'center' },
  red: { backgroundColor: '#f20b15' },
  green: { backgroundColor: '#00e84a' },
});
