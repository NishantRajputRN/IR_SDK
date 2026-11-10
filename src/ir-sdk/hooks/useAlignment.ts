import { useEffect, useMemo, useState } from 'react';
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

const TOLERANCE = 3;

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
    const magnetometerSub = magnetometer.subscribe((value) => {
      magneticHeading = (Math.atan2(value.y, value.x) * 180) / Math.PI;
    });
    const gyroscopeSub = gyroscope.subscribe(() => undefined);
    const accelerometerSub = accelerometer.subscribe(({ x, y, z }) => {
      const roll = (Math.atan2(y, z) * 180) / Math.PI;
      const pitch = (Math.atan2(-x, Math.sqrt(y * y + z * z)) * 180) / Math.PI;

      if (orientation === 'landscape' && landscapePitchBaseline === undefined) {
        landscapePitchBaseline = pitch;
      }

      // In portrait, the device X axis (pitch) is left/right and Y axis (roll) is up/down.
      // These axes rotate by 90° for landscape capture.
      const horizontalError = orientation === 'portrait' ? pitch : roll;
      const verticalError =
        orientation === 'portrait'
          ? -pitch
          : pitch - (landscapePitchBaseline ?? pitch);

      const horizontalAligned = Math.abs(horizontalError) < TOLERANCE;
      const verticalAligned = Math.abs(verticalError) < TOLERANCE;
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
    });

    return () => {
      magnetometerSub.unsubscribe();
      gyroscopeSub.unsubscribe();
      accelerometerSub.unsubscribe();
    };
  }, [active, orientation, savedLandscapePitchBaseline]);

  return useMemo(() => alignment, [alignment]);
}
