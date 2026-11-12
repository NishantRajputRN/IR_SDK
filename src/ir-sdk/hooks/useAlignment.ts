import { useEffect, useState } from 'react';
import {
  accelerometer,
  gyroscope,
  magnetometer,
  setUpdateIntervalForType,
  SensorTypes,
} from 'react-native-sensors';
import type { CaptureOrientation } from '../types/audit';

export type Alignment = {
  roll: number;
  pitch: number;
  landscapePitchBaseline?: number;
  horizontalError: number;
  verticalError: number;
  heading: number;
  isAligned: boolean;
  horizontalAligned: boolean;
  verticalAligned: boolean;
  horizontalGuidance: 'left' | 'right' | 'steady';
  verticalGuidance: 'up' | 'down' | 'steady';
};

const initial: Alignment = {
  roll: 0,
  pitch: 0,
  horizontalError: 0,
  verticalError: 0,
  heading: 0,
  isAligned: false,
  horizontalAligned: false,
  verticalAligned: false,
  horizontalGuidance: 'steady',
  verticalGuidance: 'steady',
};

// Allow 10% of the 90° tilt range on either side of level.
const TOLERANCE = 90 * 0.1;
const EXIT_TOLERANCE = TOLERANCE + 1;
const STABLE_ROTATION_RATE = 0.2;

export function useAlignment(
  active: boolean,
  orientation: CaptureOrientation,
  savedLandscapePitchBaseline?: number
) {
  const [alignment, setAlignment] = useState(initial);

  useEffect(() => {
    if (!active) {
      return;
    }
    setUpdateIntervalForType(SensorTypes.accelerometer, 50);
    setUpdateIntervalForType(SensorTypes.gyroscope, 50);
    setUpdateIntervalForType(SensorTypes.magnetometer, 100);

    let magneticHeading = 0;
    let landscapePitchBaseline = savedLandscapePitchBaseline;
    let gravity: { x: number; y: number; z: number } | undefined;
    let rotationRate = 0;
    let horizontalAligned = false;
    let verticalAligned = false;
    setAlignment(initial);
    const magnetometerSub = magnetometer.subscribe((value) => {
      magneticHeading = (Math.atan2(value.y, value.x) * 180) / Math.PI;
    }, () => { magneticHeading = 0; });
    const gyroscopeSub = gyroscope.subscribe(({ x, y, z }) => {
      rotationRate = Math.hypot(x, y, z);
    }, () => { rotationRate = 0; });
    const accelerometerSub = accelerometer.subscribe((sample) => {
      if (!Number.isFinite(Math.hypot(sample.x, sample.y, sample.z))) return;
      const weight = rotationRate > STABLE_ROTATION_RATE ? 0.5 : 0.22;
      gravity = gravity ? {
        x: gravity.x + weight * (sample.x - gravity.x),
        y: gravity.y + weight * (sample.y - gravity.y),
        z: gravity.z + weight * (sample.z - gravity.z),
      } : sample;
      const { x, y, z } = gravity;
      const roll = (Math.atan2(y, z) * 180) / Math.PI;
      const pitch = (Math.atan2(-x, Math.sqrt(y * y + z * z)) * 180) / Math.PI;

      const stable = rotationRate <= STABLE_ROTATION_RATE;
      if (stable && orientation === 'landscape' && landscapePitchBaseline === undefined) {
        landscapePitchBaseline = pitch;
      }

      // Measure lateral tilt against the upright axis of the active layout.
      const horizontalError = orientation === 'portrait'
        ? pitch
        : (Math.atan2(y * (x < 0 ? -1 : 1), Math.hypot(x, z)) * 180) / Math.PI;
      // An upright phone has no gravity component perpendicular to the screen.
      const verticalError = (Math.atan2(z, Math.hypot(x, y)) * 180) / Math.PI;

      horizontalAligned = Math.abs(horizontalError) <= (horizontalAligned ? EXIT_TOLERANCE : TOLERANCE);
      verticalAligned = Math.abs(verticalError) <= (verticalAligned ? EXIT_TOLERANCE : TOLERANCE);
      const isAligned = horizontalAligned && verticalAligned;

      const horizontalGuidance: Alignment['horizontalGuidance'] =
        horizontalAligned ? 'steady' : horizontalError > 0 ? 'left' : 'right';
      const verticalGuidance: Alignment['verticalGuidance'] = verticalAligned
        ? 'steady'
        : verticalError > 0
          ? 'down'
          : 'up';

      setAlignment({
        roll,
        pitch,
        landscapePitchBaseline,
        horizontalError,
        verticalError,
        heading: magneticHeading,
        isAligned,
        horizontalAligned,
        verticalAligned,
        horizontalGuidance,
        verticalGuidance,
      });
    }, () => setAlignment(initial));

    return () => {
      magnetometerSub.unsubscribe();
      gyroscopeSub.unsubscribe();
      accelerometerSub.unsubscribe();
    };
  }, [active, orientation, savedLandscapePitchBaseline]);

  return alignment;
}
