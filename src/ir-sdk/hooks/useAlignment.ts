import { useEffect, useRef, useState } from 'react';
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
  isMotionSteady: boolean;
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
  isMotionSteady: false,
  horizontalAligned: false,
  verticalAligned: false,
  horizontalGuidance: 'steady',
  verticalGuidance: 'steady',
};

// Allow 10% of the 90° tilt range on either side of level.
const TOLERANCE = 90 * 0.1;
const EXIT_TOLERANCE = TOLERANCE + 1;
const STABLE_ROTATION_RATE = 0.2;
const AUTO_CAPTURE_ROTATION_RATE = 0.12;
const AUTO_CAPTURE_ACCELERATION_CHANGE = 0.25;
const AUTO_CAPTURE_STEADY_MS = 500;
const AUTO_CAPTURE_SAMPLE_MAX_AGE_MS = 150;

export function useAlignment(
  active: boolean,
  orientation: CaptureOrientation,
  savedLandscapePitchBaseline?: number
) {
  const [alignment, setAlignment] = useState(initial);
  const motionSteadyUntil = useRef(0);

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
    let lastRotationAt = 0;
    let lastAccelerationAt = 0;
    let steadySince: number | undefined;
    let previousAcceleration: { x: number; y: number; z: number } | undefined;
    let horizontalAligned = false;
    let verticalAligned = false;
    setAlignment(initial);
    const magnetometerSub = magnetometer.subscribe((value) => {
      magneticHeading = (Math.atan2(value.y, value.x) * 180) / Math.PI;
    }, () => { magneticHeading = 0; });
    const gyroscopeSub = gyroscope.subscribe(({ x, y, z }) => {
      const now = Date.now();
      rotationRate = Math.hypot(x, y, z);
      if (!(rotationRate <= AUTO_CAPTURE_ROTATION_RATE) ||
          now - lastRotationAt > AUTO_CAPTURE_SAMPLE_MAX_AGE_MS) {
        steadySince = undefined;
        motionSteadyUntil.current = 0;
        setAlignment(current => current.isMotionSteady
          ? { ...current, isMotionSteady: false }
          : current);
      }
      lastRotationAt = now;
    }, () => {
      rotationRate = 0;
      lastRotationAt = 0;
      steadySince = undefined;
      motionSteadyUntil.current = 0;
      setAlignment(current => ({ ...current, isMotionSteady: false }));
    });
    const accelerometerSub = accelerometer.subscribe((sample) => {
      if (!Number.isFinite(Math.hypot(sample.x, sample.y, sample.z))) return;
      const now = Date.now();
      const accelerationChange = previousAcceleration
        ? Math.hypot(sample.x - previousAcceleration.x, sample.y - previousAcceleration.y,
            sample.z - previousAcceleration.z)
        : Infinity;
      if (now - lastAccelerationAt <= AUTO_CAPTURE_SAMPLE_MAX_AGE_MS &&
          now - lastRotationAt <= AUTO_CAPTURE_SAMPLE_MAX_AGE_MS &&
          rotationRate <= AUTO_CAPTURE_ROTATION_RATE &&
          accelerationChange <= AUTO_CAPTURE_ACCELERATION_CHANGE) {
        steadySince ??= now;
      } else {
        steadySince = undefined;
      }
      previousAcceleration = sample;
      lastAccelerationAt = now;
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

      const isMotionSteady = steadySince !== undefined && now - steadySince >= AUTO_CAPTURE_STEADY_MS;
      motionSteadyUntil.current = isMotionSteady ? Math.min(now, lastRotationAt) + AUTO_CAPTURE_SAMPLE_MAX_AGE_MS : 0;
      setAlignment({
        roll,
        pitch,
        landscapePitchBaseline,
        horizontalError,
        verticalError,
        heading: magneticHeading,
        isAligned,
        isMotionSteady,
        horizontalAligned,
        verticalAligned,
        horizontalGuidance,
        verticalGuidance,
      });
    }, () => {
      motionSteadyUntil.current = 0;
      setAlignment(initial);
    });

    return () => {
      motionSteadyUntil.current = 0;
      magnetometerSub.unsubscribe();
      gyroscopeSub.unsubscribe();
      accelerometerSub.unsubscribe();
    };
  }, [active, orientation, savedLandscapePitchBaseline]);

  return { ...alignment, motionSteadyUntil };
}
