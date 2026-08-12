import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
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
  const {
    metadata,
    orientation,
    setImage,
    goToStep,
    onClose,
    onFinish,
    capturedImages,
  } = useAudit();
  const { hasPermission, requestPermission } = useCameraPermission();
  const devices = useCameraDevices();
  const camera = useRef<Camera>(null);
  const alignment = useAlignment(hasPermission, orientation);
  const [flash, setFlash] = useState<'off' | 'on'>('off');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string>();
  const { width, height } = useWindowDimensions();
  const isLandscape = width > height;

  const wrongOrientation =
    orientation === 'landscape' ? !isLandscape : isLandscape;

  const device = devices.find((item) => item.position === 'back') ?? devices[0];
  const format = useCameraFormat(device, [{ photoResolution: 'max' }]);
  const hasRequestedCamera = devices.some((item) => item.position === 'back');
  const canUseFlash = Boolean(
    device && device.position === 'back' && (device.hasFlash || device.hasTorch)
  );

  const toggleFlash = () => {
    if (!canUseFlash) {
      setFlash('off');
      setError('Flash is not available on this camera.');
      return;
    }
    setError(undefined);
    setFlash((value) => (value === 'off' ? 'on' : 'off'));
  };

  useEffect(() => {
    if (!hasPermission) {
      requestPermission().catch(() => setError('Permission request failed.'));
    }
  }, [hasPermission, requestPermission]);

  useEffect(() => {
    if (!canUseFlash) setFlash('off');
  }, [canUseFlash]);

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
      setImage(
        await captureShelfPhoto(
          camera.current,
          canUseFlash && device?.hasFlash ? flash : 'off'
        )
      );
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

  const uploadImages = async () => {
    if (capturedImages.length === 0 || !onFinish) return;
    try {
      setError(undefined);
      setUploading(true);
      await onFinish();
    } catch (uploadError) {
      setError(
        uploadError instanceof Error
          ? uploadError.message
          : 'Unable to upload images. Please retry.'
      );
    } finally {
      setUploading(false);
    }
  };

  const instruction =
    error ??
    (!hasRequestedCamera && device
      ? 'Rear camera unavailable — using the available camera.'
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
        torch={canUseFlash && device.hasTorch && flash === 'on' ? 'on' : 'off'}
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
          <Pressable
            disabled={!device || busy}
            accessibilityLabel="Capture photo"
            onPress={capture}
            style={[styles.shutter, (!device || busy) && styles.disabled]}
          >
            {busy && <ActivityIndicator color="#5926bc" />}
          </Pressable>
          <Pressable
            disabled={!canUseFlash}
            onPress={toggleFlash}
            style={[styles.flash, !canUseFlash && styles.disabled]}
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
          disabled={!canUseFlash}
          onPress={toggleFlash}
          style={[styles.headerAction, !canUseFlash && styles.disabled]}
        >
          <Text style={styles.headerFlash}>ϟ</Text>
          <Text style={styles.headerFlashMode}>
            {flash === 'on' ? 'ON' : 'OFF'}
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
        {capturedImages.length > 0 ? (
          <Pressable
            accessibilityLabel={`View ${capturedImages.length} captured images`}
            onPress={() => goToStep('review')}
            style={styles.galleryButton}
          >
            <Image
              source={{
                uri: capturedImages[capturedImages.length - 1]?.imageUri,
              }}
              style={styles.galleryThumbnail}
            />
            <View style={styles.galleryCount}>
              <Text style={styles.galleryCountText}>
                {capturedImages.length}
              </Text>
            </View>
          </Pressable>
        ) : (
          <View style={styles.sideControl} />
        )}
        <View style={styles.captureColumn}>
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
        {capturedImages.length > 0 && onFinish ? (
          <Pressable
            accessibilityLabel={`Upload ${capturedImages.length} captured images`}
            disabled={uploading || busy}
            onPress={uploadImages}
            style={[
              styles.cameraUploadButton,
              (uploading || busy) && styles.disabled,
            ]}
          >
            {uploading ? (
              <ActivityIndicator color="#fff" size="small" />
            ) : (
              <View style={styles.cameraUploadIconCircle}>
                <Text style={styles.cameraUploadIcon}>↑</Text>
              </View>
            )}
            <Text style={styles.cameraUploadLabel}>
              {uploading ? 'Uploading' : 'Upload'}
            </Text>
          </Pressable>
        ) : (
          <View style={styles.sideControl} />
        )}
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
    right: -3,
    top: 8,
    color: '#fff',
    fontSize: 10,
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
  captureColumn: { alignItems: 'center' },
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
  sideControl: {
    width: 52,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  galleryButton: {
    width: 58,
    height: 58,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: '#fff',
    overflow: 'visible',
    backgroundColor: '#222',
  },
  galleryThumbnail: { width: '100%', height: '100%', borderRadius: 10 },
  galleryCount: {
    position: 'absolute',
    right: -8,
    top: -8,
    minWidth: 24,
    height: 24,
    borderRadius: 12,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#168fbe',
  },
  galleryCountText: { color: '#fff', fontSize: 12, fontWeight: '900' },
  cameraUploadButton: {
    width: 62,
    height: 62,
    borderRadius: 18,
    backgroundColor: '#168fbe',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,.35)',
    elevation: 4,
    shadowColor: '#0878a9',
    shadowOpacity: 0.3,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
  },
  cameraUploadIconCircle: {
    width: 29,
    height: 29,
    borderRadius: 15,
    borderWidth: 1.5,
    borderColor: '#fff',
    backgroundColor: 'rgba(255,255,255,.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cameraUploadIcon: {
    color: '#fff',
    fontSize: 20,
    fontWeight: '600',
    lineHeight: 21,
  },
  cameraUploadLabel: { color: '#fff', fontSize: 10, fontWeight: '800' },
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
