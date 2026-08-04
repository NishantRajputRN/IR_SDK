import { useEffect, useState } from 'react';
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
  useCameraPermission,
  usePhotoOutput,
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
  const {
    metadata,
    orientation,
    setImage,
    goToStep,
    onClose,
  } = useAudit();
  const { hasPermission, canRequestPermission, requestPermission } = useCameraPermission();
  const devices = useCameraDevices();
  const photoOutput = usePhotoOutput({ qualityPrioritization: 'quality' });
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
  const hasRequestedCamera = devices.some(
    (item) => item.position === requestedPosition
  );

  useEffect(() => {
    if (!hasPermission && canRequestPermission) {
      requestPermission().catch(() => setError('Permission request failed.'));
    }
  }, [hasPermission, canRequestPermission, requestPermission]);

  const capture = async () => {
    if (!hasPermission) {
      setError('Allow camera access before capturing.');
      return;
    }
    try {
      setBusy(true);
      setImage(await captureShelfPhoto(photoOutput, flash));
      goToStep('crop');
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
        style={StyleSheet.absoluteFill}
        device={device}
        // outputs={[photoOutput]}
        isActive
        resizeMode="cover"
        // torchMode={flash}
        // enableNativeTapToFocusGesture
      />
    ) : (
      <View style={styles.permission}>
        <Text style={styles.permissionText}>
          {hasPermission
            ? 'No camera is available on this device.'
            : 'Camera access is required.'}
        </Text>
        {!hasPermission && canRequestPermission && (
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
          {/* {cameraPreview} */}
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
        <IconButton label="×" onPress={closeCamera} />
        <Text style={styles.title}>Shelf alignment</Text>
        <IconButton
          label={front ? '◉' : '◌'}
          onPress={() => setFront((value) => !value)}
        />
      </View>
      <View style={styles.meta}>
        <Text style={styles.metaText}>Store: {metadata.storeName}</Text>
        <Text style={styles.metaText}>
          #{metadata.imageCounter} · {metadata.shelfType}
        </Text>
      </View>
      <View style={styles.preview}>
        {cameraPreview}
        <CameraOverlay alignment={alignment} orientation={orientation} />
      </View>
      <Text style={styles.instruction}>{instruction}</Text>
      <View style={styles.controls}>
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
  page: { flex: 1, backgroundColor: '#000', paddingTop: 52 },
  header: {
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: { color: '#fff', fontSize: 19, fontWeight: '800' },
  meta: { padding: 17, gap: 5 },
  metaText: { color: '#e4e4e4', fontSize: 12 },
  preview: { flex: 1, overflow: 'hidden' },
  permission: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    padding: 30,
    backgroundColor: '#1f1a25',
  },
  permissionText: { color: '#fff', fontSize: 17 },
  instruction: {
    color: '#fff',
    textAlign: 'center',
    alignSelf: 'center',
    backgroundColor: '#767681',
    borderRadius: 21,
    overflow: 'hidden',
    padding: 11,
    marginVertical: 15,
  },
  controls: {
    height: 95,
    paddingHorizontal: 30,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  shutter: {
    height: 76,
    width: 76,
    borderRadius: 38,
    backgroundColor: '#fff',
    justifyContent: 'center',
    alignItems: 'center',
  },
  disabled: { opacity: 0.4 },
  zoom: {
    width: 58,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#37333f',
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomText: { color: '#fff', fontWeight: '700' },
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
