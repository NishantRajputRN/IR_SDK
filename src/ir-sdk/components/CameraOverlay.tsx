import { useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import type { Alignment } from '../hooks/useAlignment';
import type { CaptureOrientation } from '../types/audit';

type CaptureDirection = 'left' | 'right' | 'down';

function MovingDirectionArrow({ direction }: { direction: CaptureDirection }) {
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    progress.setValue(0);
    const animation = Animated.loop(
      Animated.timing(progress, {
        toValue: 1,
        duration: 900,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: true,
      })
    );
    animation.start();
    return () => animation.stop();
  }, [direction, progress]);

  const translateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: direction === 'left' ? [18, -18] : [-18, 18],
  });
  const translateY = progress.interpolate({
    inputRange: [0, 1],
    outputRange: direction === 'down' ? [-18, 18] : [0, 0],
  });

  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.movingArrow, { transform: [{ translateX }, { translateY }] }]}
    >
      <Text style={styles.movingArrowText}>
        {direction === 'left' ? '←' : direction === 'right' ? '→' : '↓'}
      </Text>
    </Animated.View>
  );
}

export function CameraOverlay({
  alignment,
  orientation,
  showDirections = false,
  selectedDirection,
  onDirectionPress,
}: {
  alignment: Alignment;
  orientation: CaptureOrientation;
  showDirections?: boolean;
  selectedDirection?: CaptureDirection;
  onDirectionPress?: (direction: CaptureDirection) => void;
}) {
  const horizontalError = alignment.horizontalError;
  const verticalError = alignment.verticalError;

  // Use the same aligned flags the hook already computed, so overlay and
  // instruction text can never disagree with each other.
  const horizontalAligned = alignment.horizontalAligned;
  const verticalAligned = alignment.verticalAligned;

  // Keep the dot centres inside their bordered tracks. The old limits
  // (105/115) were larger than the rendered portrait controls, so larger tilt
  // values moved both dots outside the white capsules.
  const horizontalOffset = Math.max(-38, Math.min(38, horizontalError * 4));
  const verticalSensitivity = orientation === 'landscape' ? 3 : 7;
  const verticalLimit = orientation === 'landscape' ? 48 : 62;
  const verticalOffset = Math.max(
    -verticalLimit,
    Math.min(verticalLimit, verticalError * verticalSensitivity)
  );

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      <View pointerEvents="none" style={styles.grid}>
        <View style={[styles.v, styles.firstVertical]} />
        <View style={[styles.v, styles.secondVertical]} />
        <View style={[styles.h, styles.firstHorizontal]} />
        <View style={[styles.h, styles.secondHorizontal]} />
      </View>
      {showDirections && (
        <View pointerEvents="box-none" style={styles.guidance}>
          {selectedDirection ? (
            <MovingDirectionArrow direction={selectedDirection} />
          ) : (<>
          <Pressable
            accessibilityLabel="Show previous image on the right"
            onPress={() => onDirectionPress?.('left')}
            style={[styles.directionArrow, styles.leftArrow]}
          >
            <Text style={styles.arrowText}>←</Text>
          </Pressable>
          <Pressable
            accessibilityLabel="Show previous image on the left"
            onPress={() => onDirectionPress?.('right')}
            style={[styles.directionArrow, styles.rightArrow]}
          >
            <Text style={styles.arrowText}>→</Text>
          </Pressable>
          <Pressable
            accessibilityLabel="Show previous image at the top"
            onPress={() => onDirectionPress?.('down')}
            style={[styles.directionArrow, styles.verticalArrow]}
          >
            <Text style={styles.arrowText}>↓</Text>
          </Pressable>
          </>)}
        </View>
      )}
      <View pointerEvents="none" style={styles.horizontal}>
        <View style={styles.horizontalTrack} />
        <View
          style={[
            styles.dot,
            horizontalAligned ? styles.green : styles.red,
            { transform: [{ translateX: horizontalOffset }] },
          ]}
        />
      </View>
      <View pointerEvents="none" style={styles.vertical}>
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
  guidance: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  directionArrow: {
    position: 'absolute',
    width: 62,
    height: 62,
    alignItems: 'center',
    justifyContent: 'center',
    opacity: 0.72,
  },
  leftArrow: { left: '20%', top: '45%' },
  rightArrow: { right: '20%', top: '45%' },
  verticalArrow: {
    left: '50%',
    top: '57%',
    marginLeft: -31,
  },
  arrowText: {
    color: '#fff',
    fontSize: 54,
    lineHeight: 58,
    fontWeight: '900',
    textAlign: 'center',
    textShadowColor: 'rgba(0,0,0,.65)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 4,
  },
  movingArrow: {
    position: 'absolute',
    left: '50%',
    top: '49%',
    width: 84,
    height: 84,
    marginLeft: -42,
    marginTop: -42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  movingArrowText: {
    color: '#fff',
    fontSize: 72,
    lineHeight: 78,
    fontWeight: '900',
    textAlign: 'center',
    transform: [{ scaleX: 0.78 }],
    textShadowColor: 'rgba(0,0,0,.8)',
    textShadowOffset: { width: 0, height: 3 },
    textShadowRadius: 6,
  },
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
