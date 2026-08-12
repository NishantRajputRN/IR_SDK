import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  Camera,
  useCameraDevices,
  useCameraFormat,
  useCameraPermission,
} from 'react-native-vision-camera';
import Orientation from 'react-native-orientation-locker';
import { CameraOverlay } from '../components/CameraOverlay';
import { ActionButton, IconButton } from '../components/ui';
import { useAlignment } from '../hooks/useAlignment';
import { useAudit } from '../context/AuditContext';
import { captureShelfPhoto } from '../camera/capture';

function alignmentInstruction(
  horizontalGuidance: 'left' | 'right' | 'steady',
  verticalGuidance: 'up' | 'down' | 'steady'
): string {
  const parts: string[] = [];
  if (horizontalGuidance !== 'steady') {
    parts.push(horizontalGuidance);
  }
  if (verticalGuidance !== 'steady') {
    parts.push(verticalGuidance);
  }
  if (parts.length === 0) {
    return 'Aligned — capture when ready.';
  }
  return `Move phone ${parts.join(' and ')} to align the shelf.`;
}

export function CameraScreen() {
  const { metadata, orientation, setImage, goToStep, onClose } = useAudit();
  const { hasPermission, requestPermission } = useCameraPermission();
  const devices = useCameraDevices();
  const camera = useRef<Camera>(null);
  const alignment = useAlignment(hasPermission, orientation);
  const [zoom] = useState(1);
  const [front, setFront] = useState(false);
  const [flash, setFlash] = useState<'off' | 'on'>('off');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const { width, height } = useWindowDimensions();
  const isLandscape = width > height;

  const wrongOrientation =
    orientation === 'landscape' ? !isLandscape : isLandscape;

  const requestedPosition = front ? 'front' : 'back';

  const device =
    devices.find((item) => item.position === requestedPosition) ?? devices[0];
  const format = useCameraFormat(device, [{ photoResolution: 'max' }]);
  const hasRequestedCamera = devices.some(
    (item) => item.position === requestedPosition
  );

  useEffect(() => {
    if (!hasPermission) {
      requestPermission().catch(() => setError('Permission request failed.'));
    }
  }, [hasPermission, requestPermission]);

  const capture = async () => {
    if (!hasPermission) {
      setError('Allow camera access before capturing.');
      return;
    }
    if (!camera.current) {
      setError('Camera is not ready yet.');
      return;
    }
    try {
      setBusy(true);
      setImage(await captureShelfPhoto(camera.current, flash));
      goToStep('blur');
    } catch {
      setError('Capture failed. Check camera availability and try again.');
    } finally {
      setBusy(false);
    }
  };

  const closeCamera = () => {
    Orientation.unlockAllOrientations();
    if (onClose) {
      onClose();
    } else {
      goToStep('orientation');
    }
  };

  const instruction =
    error ??
    (!hasRequestedCamera && device
      ? `${requestedPosition === 'back' ? 'Rear' : 'Front'} camera unavailable — using the available camera.`
      : alignmentInstruction(
          alignment.horizontalGuidance,
          alignment.verticalGuidance
        ));

  const cameraPreview =
    hasPermission && device ? (
      <Camera
        ref={camera}
        style={StyleSheet.absoluteFill}
        device={device}
        format={format}
        isActive
        photo
        photoQualityBalance="quality"
        resizeMode="cover"
      />
    ) : (
      <View style={styles.permission}>
        <Text style={styles.permissionText}>
          {hasPermission
            ? 'No camera is available on this device.'
            : 'Camera access is required.'}
        </Text>
        {!hasPermission && (
          <ActionButton label="Allow camera" onPress={requestPermission} />
        )}
      </View>
    );

  if (isLandscape) {
    return (
      <View style={styles.landscapePage}>
        <View style={styles.landscapeRail}>
          <IconButton label="×" onPress={closeCamera} />
          <View style={styles.landscapeMeta}>
            <Text style={styles.metaText}>Store : {metadata.storeName}</Text>
            <Text style={styles.metaText}>Type : {metadata.shelfType}</Text>
            <Text style={styles.metaText}>
              Photo Taken : {metadata.imageCounter}
            </Text>
            <Text style={styles.metaText}>Orientation : ▭</Text>
          </View>
        </View>
        <View style={styles.landscapePreview}>
          {cameraPreview}
          <CameraOverlay alignment={alignment} orientation={orientation} />
          <Text style={styles.landscapeInstruction}>{instruction}</Text>
        </View>
        <View style={styles.landscapeControls}>
          <Pressable disabled style={[styles.zoom, styles.disabled]}>
            <Text style={styles.zoomText}>{zoom.toFixed(1)}×</Text>
          </Pressable>
          <Pressable
            disabled={!device || busy}
            accessibilityLabel="Capture photo"
            onPress={capture}
            style={[styles.shutter, (!device || busy) && styles.disabled]}
          >
            {busy && <ActivityIndicator color="#5926bc" />}
          </Pressable>
          <Pressable
            onPress={() => setFlash((f) => (f === 'off' ? 'on' : 'off'))}
            style={styles.flash}
          >
            <Text style={styles.flashText}>{flash === 'on' ? '⚡' : '◌'}</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.page}>
      <View style={styles.header}>
        <View style={styles.headerSpacer} />
        <Pressable
          accessibilityLabel="Toggle flash"
          onPress={() => setFlash((value) => (value === 'off' ? 'on' : 'off'))}
          style={styles.headerAction}
        >
          <Text style={styles.headerFlash}>ϟ</Text>
          <Text style={styles.headerFlashMode}>
            {flash === 'on' ? 'ON' : 'A'}
          </Text>
        </Pressable>
        <Pressable
          accessibilityLabel="Close camera"
          onPress={closeCamera}
          style={styles.headerAction}
        >
          <Text style={styles.closeText}>×</Text>
        </Pressable>
      </View>
      {!alignment.isAligned && (
        <View style={styles.tiltAlert}>
          <Text style={styles.tiltIcon}>⚠</Text>
          <Text style={styles.tiltText}>
            Tilt alert! Adjust for straight photos.
          </Text>
        </View>
      )}
      <View style={styles.preview}>
        {cameraPreview}
        <CameraOverlay alignment={alignment} orientation={orientation} />
      </View>
      <View style={styles.controls}>
        <Pressable
          accessibilityLabel="Switch camera"
          onPress={() => setFront((value) => !value)}
          style={styles.sideControl}
        >
          <Text style={styles.switchText}>↻</Text>
        </Pressable>
        <View style={styles.captureColumn}>
          <View style={styles.zoom}>
            <Text style={styles.zoomText}>{zoom.toFixed(1)}x</Text>
          </View>
          <Pressable
            disabled={!device || busy || wrongOrientation}
            accessibilityLabel="Capture photo"
            onPress={capture}
            style={[
              styles.shutterRing,
              (!device || busy || wrongOrientation) && styles.disabled,
            ]}
          >
            <View style={styles.shutter}>
              {busy && <ActivityIndicator color="#111" />}
            </View>
          </Pressable>
        </View>
        <View style={styles.sideControl} />
      </View>

      {wrongOrientation && (
        <View style={styles.orientationScrim}>
          <View style={styles.orientationDialog}>
            <Text style={styles.warningIcon}>⚠</Text>
            <Text style={styles.warningTitle}>Wrong Device Orientation</Text>
            <Text style={styles.warningBody}>
              Please rotate your device to the selected orientation before
              continuing.
            </Text>
            <View style={styles.modeBadge}>
              <Text style={styles.modeBadgeText}>
                {orientation === 'landscape'
                  ? 'Landscape Mode Required'
                  : 'Portrait Mode Required'}
              </Text>
            </View>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#000', paddingTop: 20 },
  header: {
    height: 72,
    paddingHorizontal: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerSpacer: { width: 54 },
  headerAction: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerFlash: {
    color: '#fff',
    fontSize: 31,
    fontWeight: '800',
    lineHeight: 32,
  },
  headerFlashMode: {
    position: 'absolute',
    right: 3,
    top: 8,
    color: '#fff',
    fontSize: 14,
    fontWeight: '800',
  },
  closeText: { color: '#fff', fontSize: 50, fontWeight: '200', lineHeight: 50 },
  metaText: { color: '#e4e4e4', fontSize: 12 },
  preview: { flex: 1, overflow: 'hidden', minHeight: 360 },
  permission: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    padding: 30,
    backgroundColor: '#1f1a25',
  },
  permissionText: { color: '#fff', fontSize: 17 },
  tiltAlert: {
    position: 'absolute',
    zIndex: 5,
    top: 82,
    alignSelf: 'center',
    maxWidth: '78%',
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    paddingHorizontal: 15,
    paddingVertical: 11,
    backgroundColor: '#e4003b',
    borderRadius: 12,
  },
  tiltIcon: { fontSize: 20 },
  tiltText: { color: '#fff', fontSize: 15, fontWeight: '600', flexShrink: 1 },
  controls: {
    height: 135,
    paddingHorizontal: 28,
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
  },
  captureColumn: { alignItems: 'center', gap: 8 },
  shutterRing: {
    height: 76,
    width: 76,
    borderRadius: 38,
    borderWidth: 4,
    borderColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutter: {
    height: 62,
    width: 62,
    borderRadius: 31,
    backgroundColor: '#fff',
    justifyContent: 'center',
    alignItems: 'center',
  },
  disabled: { opacity: 0.4 },
  zoom: {
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 2,
    borderColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  sideControl: {
    width: 52,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  switchText: { color: '#fff', fontSize: 32 },
  flash: {
    width: 58,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#37333f',
    alignItems: 'center',
    justifyContent: 'center',
  },
  flashText: { color: '#fff', fontSize: 22 },
  orientationScrim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,.8)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
  },
  orientationDialog: {
    backgroundColor: '#fff',
    borderRadius: 30,
    padding: 32,
    maxWidth: 450,
    alignItems: 'center',
  },
  warningIcon: { fontSize: 56, color: '#ff8a00' },
  warningTitle: {
    fontSize: 26,
    fontWeight: '900',
    color: '#c52c30',
    marginTop: 12,
    textAlign: 'center',
  },
  warningBody: {
    fontSize: 18,
    lineHeight: 25,
    color: '#4b4b4b',
    textAlign: 'center',
    marginTop: 20,
  },
  modeBadge: {
    marginTop: 25,
    borderRadius: 26,
    paddingHorizontal: 24,
    paddingVertical: 14,
    backgroundColor: '#ff8a00',
  },
  modeBadgeText: { color: '#fff', fontSize: 17, fontWeight: '800' },
  landscapePage: { flex: 1, flexDirection: 'row', backgroundColor: '#000' },
  landscapeRail: {
    width: '24%',
    minWidth: 245,
    padding: 28,
    justifyContent: 'space-between',
  },
  landscapeMeta: { gap: 5, marginBottom: '52%' },
  landscapePreview: { flex: 1, overflow: 'hidden', position: 'relative' },
  landscapeInstruction: {
    position: 'absolute',
    alignSelf: 'center',
    bottom: 18,
    color: '#fff',
    backgroundColor: 'rgba(110,110,120,.85)',
    borderRadius: 22,
    paddingHorizontal: 16,
    paddingVertical: 10,
    fontSize: 16,
  },
  landscapeControls: {
    width: '19%',
    minWidth: 165,
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingVertical: 24,
  },
});
