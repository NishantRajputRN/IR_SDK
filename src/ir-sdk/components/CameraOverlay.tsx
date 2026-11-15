import { useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, View } from 'react-native';
import type { Alignment } from '../hooks/useAlignment';
import type { CaptureOrientation } from '../types/audit';

type CaptureDirection = 'left' | 'right' | 'down';
const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

function DirectionArrowIcon({ direction, selected }: { direction: CaptureDirection; selected: boolean }) {
  const color = selected ? '#ffe09a' : '#fff';
  const rotation =
    direction === 'left' ? '180deg' : direction === 'down' ? '90deg' : '0deg';

  return (
    <View style={[styles.arrowIcon, { transform: [{ rotate: rotation }] }]}>
      <View style={[styles.arrowShaft, { backgroundColor: color }]} />
      <View style={[styles.arrowHead, { borderLeftColor: color }]} />
    </View>
  );
}

export function CameraOverlay({
  alignment,
  showLevel = true,
  orientation,
  showDirections = false,
  selectedDirection,
  flowLocked = false,
  onDirectionPress,
  gridBounds,
}: {
  alignment: Alignment;
  showLevel?: boolean;
  orientation: CaptureOrientation;
  showDirections?: boolean;
  selectedDirection?: CaptureDirection;
  flowLocked?: boolean;
  onDirectionPress?: (direction: CaptureDirection) => void;
  gridBounds?: { left: number; top: number; width: number; height: number };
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
  const arrowProgress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    arrowProgress.stopAnimation();
    arrowProgress.setValue(0);
    if (!selectedDirection) return;

    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(arrowProgress, {
          toValue: 1,
          duration: 450,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(arrowProgress, {
          toValue: 0,
          duration: 450,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );
    animation.start();
    return () => animation.stop();
  }, [arrowProgress, selectedDirection]);

  const horizontalArrowTravel = arrowProgress.interpolate({
    inputRange: [0, 1],
    outputRange: selectedDirection === 'left' ? [6, -6] : [-6, 6],
  });
  const verticalArrowTravel = arrowProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [-6, 6],
  });
  const selectedArrowTransform =
    selectedDirection === 'left' || selectedDirection === 'right'
      ? [{ translateX: horizontalArrowTravel }, { scale: 0.82 }]
      : [{ translateY: verticalArrowTravel }, { scale: 0.82 }];

  return (
    <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, styles.overlay]}>
      <View
        pointerEvents="none"
        style={[styles.grid, gridBounds]}
      >
        <View style={[styles.v, styles.firstVertical]} />
        <View style={[styles.v, styles.secondVertical]} />
        <View style={[styles.h, styles.firstHorizontal]} />
        <View style={[styles.h, styles.secondHorizontal]} />
      </View>
      {showDirections && (
        <View
          pointerEvents="box-none"
          style={[styles.guidance, gridBounds ? [styles.previewGuidance, gridBounds] : StyleSheet.absoluteFill]}
        >
          {(!flowLocked || selectedDirection === 'left') && <AnimatedPressable
            accessibilityLabel="Show previous image on the right"
            accessibilityState={{ disabled: flowLocked }}
            disabled={flowLocked}
            onPress={() => onDirectionPress?.('left')}
            style={[
              styles.directionArrow,
              styles.leftArrow,
              gridBounds && styles.previewLeftArrow,
              selectedDirection === 'left' && styles.selectedArrow,
              selectedDirection === 'left' && { transform: selectedArrowTransform },
            ]}
          >
            <DirectionArrowIcon direction="left" selected={selectedDirection === 'left'} />
          </AnimatedPressable>}
          {(!flowLocked || selectedDirection === 'right') && <AnimatedPressable
            accessibilityLabel="Show previous image on the left"
            accessibilityState={{ disabled: flowLocked }}
            disabled={flowLocked}
            onPress={() => onDirectionPress?.('right')}
            style={[
              styles.directionArrow,
              styles.rightArrow,
              gridBounds && styles.previewRightArrow,
              selectedDirection === 'right' && styles.selectedArrow,
              selectedDirection === 'right' && { transform: selectedArrowTransform },
            ]}
          >
            <DirectionArrowIcon direction="right" selected={selectedDirection === 'right'} />
          </AnimatedPressable>}
          {(!flowLocked || selectedDirection === 'down') && <AnimatedPressable
            accessibilityLabel="Show previous image at the top"
            accessibilityState={{ disabled: flowLocked }}
            disabled={flowLocked}
            onPress={() => onDirectionPress?.('down')}
            style={[
              styles.directionArrow,
              styles.verticalArrow,
              selectedDirection === 'down' && styles.selectedArrow,
              selectedDirection === 'down' && { transform: selectedArrowTransform },
            ]}
          >
            <DirectionArrowIcon direction="down" selected={selectedDirection === 'down'} />
          </AnimatedPressable>}
        </View>
      )}
      {showLevel && (
        <>
          <View pointerEvents="none" style={styles.horizontal}>
            <View style={styles.horizontalTrack} />
            <View
              style={[
                styles.dot,
                horizontalAligned ? styles.green : styles.red,
                { transform: [{ translateX: horizontalAligned ? 0 : horizontalOffset }] },
              ]}
            />
          </View>
          <View pointerEvents="none" style={styles.vertical}>
            <View style={styles.verticalTrack} />
            <View
              style={[
                styles.dot,
                verticalAligned ? styles.green : styles.red,
                { transform: [{ translateY: verticalAligned ? 0 : verticalOffset }] },
              ]}
            />
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    zIndex: 12,
    elevation: 12,
  },
  grid: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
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
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 13,
    elevation: 13,
  },
  directionArrow: {
    position: 'absolute',
    width: 62,
    height: 62,
    alignItems: 'center',
    justifyContent: 'center',
    opacity: 0.72,
  },
  selectedArrow: {
    opacity: 1,
  },
  leftArrow: { left: '20%', top: '45%' },
  rightArrow: { right: '20%', top: '45%' },
  previewGuidance: { position: 'absolute', overflow: 'hidden' },
  previewLeftArrow: { left: 12, top: '50%', marginTop: -31 },
  previewRightArrow: { right: 12, top: '50%', marginTop: -31 },
  verticalArrow: {
    left: '50%',
    top: '57%',
    marginLeft: -31,
  },
  arrowIcon: {
    width: 52,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  arrowShaft: {
    position: 'absolute',
    left: 4,
    width: 32,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#fff',
  },
  arrowHead: {
    position: 'absolute',
    right: 2,
    width: 0,
    height: 0,
    borderTopWidth: 12,
    borderBottomWidth: 12,
    borderLeftWidth: 18,
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
    borderLeftColor: '#fff',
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
    top: '50%',
    marginTop: -1,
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
    left: '50%',
    marginLeft: -1,
    width: 2,
    backgroundColor: '#fff',
  },
  dot: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    marginTop: -5,
    marginLeft: -5,
    height: 10,
    width: 10,
    borderRadius: 5,
  },
  red: { backgroundColor: '#f20b15' },
  green: { backgroundColor: '#00e84a' },
});
