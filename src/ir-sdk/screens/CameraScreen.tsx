import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  Camera,
  useCameraDevices,
  usePhotoOutput,
  type CameraRef,
  useCameraPermission,
} from 'react-native-vision-camera';
import { NativeNitroImage, type Image as CameraPreviewImage } from 'react-native-nitro-image';
import Orientation, { OrientationType } from 'react-native-orientation-locker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CameraOverlay } from '../components/CameraOverlay';
import { ActionButton } from '../components/ui';
import { useAlignment } from '../hooks/useAlignment';
import { useAudit } from '../context/AuditContext';
import { captureShelfPhoto, ensureCapturedPhotoExifOrientation } from '../camera/capture';

function toLocalIsoTimestamp(date: Date) {
  const pad = (value: number, length = 2) =>
    String(value).padStart(length, '0');
  const offsetMinutes = -date.getTimezoneOffset();
  const offsetSign = offsetMinutes >= 0 ? '+' : '-';
  const absoluteOffset = Math.abs(offsetMinutes);
  const timezoneOffset = `${offsetSign}${pad(
    Math.floor(absoluteOffset / 60)
  )}:${pad(absoluteOffset % 60)}`;

  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}` +
    timezoneOffset
  );
}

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
  const insets = useSafeAreaInsets();
  const {
    metadata,
    orientation,
    orientationSelected,
    setImage,
    saveCurrentImage,
    setOrientation,
    goToStep,
    onClose,
    onFinish,
    capturedImages,
    resumedImageCount,
    captureDirection,
    captureFlowLocked,
    overlapGuideImageUri,
    recaptureReferenceUri,
    sideOverlapGuide,
    setCaptureDirection,
  } = useAudit();
  const { hasPermission, requestPermission } = useCameraPermission();
  const devices = useCameraDevices();
  const camera = useRef<CameraRef>(null);
  const [flash, setFlash] = useState<'off' | 'on'>('off');
  const [cameraReady, setCameraReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const activeCapture = useRef<number | null>(null);
  const [quickPreview, setQuickPreview] = useState<CameraPreviewImage>();
  useEffect(() => () => { activeCapture.current = null; }, []);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string>();
  const [deviceOrientation, setDeviceOrientation] = useState<OrientationType>();
  const [cameraViewport, setCameraViewport] = useState<{
    width: number;
    height: number;
    landscape: boolean;
  }>();
  const { width, height } = useWindowDimensions();
  const isLandscape = width > height;
  const device = devices.find((item) => item.position === 'back') ?? devices[0];
  const targetResolution = useMemo(
    () => device?.getSupportedResolutions('photo').reduce<{ width: number; height: number } | undefined>(
      (largest, size) => !largest || size.width * size.height > largest.width * largest.height
        ? size : largest,
      undefined
    ),
    [device]
  );
  const photoOutput = usePhotoOutput({
    targetResolution,
    qualityPrioritization: 'quality',
    previewImageTargetSize: device?.supportsPreviewImage ? { width: 768, height: 768 } : undefined,
  });
  const outputs = useMemo(() => [photoOutput], [photoOutput]);

  const deviceIsPortrait =
    deviceOrientation === OrientationType.PORTRAIT ||
    deviceOrientation === OrientationType['PORTRAIT-UPSIDEDOWN'];
  const deviceIsLandscape =
    deviceOrientation === OrientationType['LANDSCAPE-LEFT'] ||
    deviceOrientation === OrientationType['LANDSCAPE-RIGHT'];
  const captureOrientation = orientationSelected
    ? orientation
    : deviceIsLandscape || (!deviceIsPortrait && isLandscape)
      ? 'landscape'
      : 'portrait';
  const lastCapturedImage = capturedImages[capturedImages.length - 1];
  const alignment = useAlignment(
    hasPermission,
    captureOrientation,
    captureOrientation === 'landscape'
      ? lastCapturedImage?.captureMetadata?.landscapePitchBaseline
      : undefined
  );
  const wrongOrientation =
    orientationSelected &&
    (orientation === 'landscape' ? deviceIsPortrait : deviceIsLandscape);
  const previousImageUri = lastCapturedImage?.imageUri;
  const recaptureGuideUri =
    capturedImages.length === 0 ? recaptureReferenceUri : undefined;
  const ghostImageUri = overlapGuideImageUri ?? previousImageUri ?? recaptureGuideUri;
  const ghostGuideDirection = captureDirection ?? (recaptureGuideUri ? 'down' : undefined);
  const isProductFrontBackCapture =
    metadata.captureMode === 'product-front-back';
  // The scanner already captured and tagged the barcode photo. Only one
  // camera capture (the product facing) is required after the scanner step.
  const requiredImageCount = 1;
  const directionRequired = Boolean(
    !isProductFrontBackCapture && previousImageUri && !captureDirection
  );
  const hasFacingImage = capturedImages.some(
    (image) => image.imageRole === 'facing'
  );
  const hasBarcodeImage = capturedImages.some(
    (image) => image.imageRole === 'barcode'
  );
  const captureGuide = isProductFrontBackCapture
    ? !hasFacingImage
      ? 'Capture product facing image'
      : !hasBarcodeImage
        ? 'Capture product backside/barcode image'
        : 'Capture additional product images or upload'
    : '';
  const canUpload = isProductFrontBackCapture
    ? hasBarcodeImage && hasFacingImage
    : capturedImages.length - resumedImageCount >= requiredImageCount;
  const ghostPercent = 20;
  const previewHeight = isLandscape ? height : Math.max(360, height - 227);
  const landscapeControlsWidth = 76;
  const landscapeControlsRight = 20 + insets.right;
  // Let the preview tuck underneath the control rail to reduce the
  // black gap next to the shutter while keeping the controls above the image.
  const landscapeCameraRight =
    landscapeControlsWidth + landscapeControlsRight - 96;
  const measuredLandscapeViewport =
    cameraViewport?.landscape === true ? cameraViewport : undefined;
  const landscapeCameraWidth = Math.max(
    1,
    measuredLandscapeViewport?.width ?? width - landscapeCameraRight
  );
  const landscapeCameraHeight = Math.max(
    1,
    measuredLandscapeViewport?.height ?? height
  );
  // This camera enables photo only. Its native preview follows the photo
  // aspect ratio, so use that same ratio to exclude the black side bars.
  const previewResolution = photoOutput.currentResolution ?? targetResolution;
  const formatWidth = previewResolution?.width ?? width;
  const formatHeight = previewResolution?.height ?? height;
  const landscapePreviewAspect =
    Math.max(formatWidth, formatHeight) /
    Math.max(1, Math.min(formatWidth, formatHeight));
  const landscapePreviewWidth = Math.min(
    landscapeCameraWidth,
    landscapeCameraHeight * landscapePreviewAspect
  );
  const landscapePreviewHeight = Math.min(
    landscapeCameraHeight,
    landscapeCameraWidth / landscapePreviewAspect
  );
  const landscapePreviewLeft =
    (landscapeCameraWidth - landscapePreviewWidth) / 2;
  const landscapePreviewTop =
    (landscapeCameraHeight - landscapePreviewHeight) / 2;
  const landscapeVisibleWidth = Math.max(
    1,
    Math.min(
      landscapeCameraWidth,
      width - landscapeControlsRight - landscapeControlsWidth
    )
  );
  const landscapeVisiblePreviewLeft = Math.min(
    landscapeVisibleWidth,
    landscapePreviewLeft
  );
  const landscapeVisiblePreviewRight = Math.max(
    landscapeVisiblePreviewLeft,
    Math.min(
      landscapeVisibleWidth,
      landscapePreviewLeft + landscapePreviewWidth
    )
  );
  const landscapeVisiblePreviewWidth = Math.max(
    1,
    landscapeVisiblePreviewRight - landscapeVisiblePreviewLeft
  );
  const landscapeGhostStripWidth =
    landscapeVisiblePreviewWidth * (ghostPercent / 100);
  // Anchor side strips to the visible photo edges. The shared preview
  // clip keeps them off the black bars while retaining full preview scale.
  // Match the live preview's full image scale; reveal only its bottom
  // overlap at the top of the next capture, inside the existing preview clip.
  const landscapeTopGhostWidth = landscapePreviewWidth;
  const landscapeTopGhostHeight = landscapePreviewHeight;
  const landscapeTopGhostVisibleHeight = ghostPercent / 100;
  const landscapeTopGhostLeft =
    landscapePreviewLeft - landscapeVisiblePreviewLeft;
  const renderGhostGuide = (
    imageUri: string,
    direction: NonNullable<typeof captureDirection>,
    showLabel: boolean
  ) => {
    const landscapeGhostLeft =
      direction === 'left'
        ? landscapeVisiblePreviewWidth - landscapeGhostStripWidth
        : 0;

    const ghostContainerStyle = isLandscape
      ? direction === 'left'
        ? {
            left: landscapeGhostLeft,
            top: 0,
            width: landscapeGhostStripWidth,
            height: landscapePreviewHeight,
          }
        : direction === 'right'
          ? {
              left: landscapeGhostLeft,
              top: 0,
              width: landscapeGhostStripWidth,
              height: landscapePreviewHeight,
            }
          : {
              left: 0,
              top: 0,
              width: landscapeVisiblePreviewWidth,
              height: landscapeTopGhostHeight * landscapeTopGhostVisibleHeight,
            }
      : direction === 'left'
        ? { top: 0, right: 0, bottom: 0, width: `${ghostPercent}%` }
        : direction === 'right'
          ? { top: 0, left: 0, bottom: 0, width: `${ghostPercent}%` }
          : { top: 0, left: 0, right: 0, height: `${ghostPercent}%` };
    const ghostImageStyle = isLandscape
      ? direction === 'left'
        ? {
            left: 0,
            top: 0,
            width: landscapePreviewWidth,
            height: landscapePreviewHeight,
          }
        : direction === 'right'
          ? {
              right: 0,
              top: 0,
              width: landscapePreviewWidth,
              height: landscapePreviewHeight,
            }
          : {
              left: landscapeTopGhostLeft,
              top: -landscapeTopGhostHeight * (1 - landscapeTopGhostVisibleHeight),
              width: landscapeTopGhostWidth,
              height: landscapeTopGhostHeight,
            }
      : direction === 'left'
        ? { left: 0, top: 0, width, height: previewHeight }
        : direction === 'right'
          ? { right: 0, top: 0, width, height: previewHeight }
          : { left: 0, bottom: 0, width, height: previewHeight };
    const ghostBoundaryStyle =
      direction === 'left'
        ? styles.overlapGuideBoundaryLeft
        : direction === 'right'
          ? styles.overlapGuideBoundaryRight
          : styles.overlapGuideBoundaryBottom;

    return (
      <View
        pointerEvents="none"
        style={[styles.overlapGuide, ghostContainerStyle]}
      >
        <Image
          source={{ uri: imageUri }}
          resizeMode="stretch"
          style={[styles.overlapGuideImage, ghostImageStyle]}
        />
        <View style={ghostBoundaryStyle} />
        {showLabel && (
          <View style={styles.overlapGuideLabel}>
            <Text style={styles.overlapGuideLabelText}>
              ALIGN PREVIOUS {ghostPercent}%
            </Text>
          </View>
        )}
      </View>
    );
  };

  const overlapGuideContent = ghostImageUri && ghostGuideDirection ? (
    <>
      {sideOverlapGuide &&
        renderGhostGuide(sideOverlapGuide.imageUri, sideOverlapGuide.direction, false)}
      {renderGhostGuide(ghostImageUri, ghostGuideDirection, true)}
    </>
  ) : null;
  const overlapGuide = overlapGuideContent
    ? isLandscape
      ? <View
          pointerEvents="none"
          style={[
            styles.landscapeOverlapClip,
            {
              left: landscapeVisiblePreviewLeft,
              top: landscapePreviewTop,
              width: landscapeVisiblePreviewWidth,
              height: landscapePreviewHeight,
            },
          ]}
        >
          {overlapGuideContent}
        </View>
      : overlapGuideContent
    : null;

  // Leave exposure compensation unset so the camera's native auto-exposure
  // meters the live scene without an added positive bias that can wash out
  // bright shelf areas.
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

  useEffect(() => {
    if (!cameraReady || !device?.supportsFocusMetering) return;
    camera.current?.focusTo({ x: width / 2, y: height / 2 }).catch(() => {
      // Continuous autofocus remains active when explicit focus is rejected.
    });
  }, [cameraReady, device?.supportsFocusMetering, height, width]);

  useEffect(() => {
    if (!orientationSelected) return;
    if (orientation === 'landscape') {
      Orientation.lockToLandscape();
    } else {
      Orientation.lockToPortrait();
    }
  }, [orientation, orientationSelected]);

  useEffect(() => {
    const updateDeviceOrientation = (nextOrientation: OrientationType) => {
      // FACE-UP, FACE-DOWN and UNKNOWN do not reliably describe whether the
      // phone is being held in portrait or landscape. Retain the last valid
      // physical orientation until the sensor reports a useful value.
      if (
        nextOrientation === OrientationType.PORTRAIT ||
        nextOrientation === OrientationType['PORTRAIT-UPSIDEDOWN'] ||
        nextOrientation === OrientationType['LANDSCAPE-LEFT'] ||
        nextOrientation === OrientationType['LANDSCAPE-RIGHT']
      ) {
        setDeviceOrientation(nextOrientation);
      }
    };

    Orientation.getDeviceOrientation(updateDeviceOrientation);
    Orientation.addDeviceOrientationListener(updateDeviceOrientation);
    return () => {
      Orientation.removeDeviceOrientationListener(updateDeviceOrientation);
    };
  }, []);

  const capture = async () => {
    if (activeCapture.current) return;
    if (!hasPermission) {
      setError('Allow camera access before capturing.');
      return;
    }
    if (!camera.current) {
      setError('Camera is not ready yet.');
      return;
    }
    // An automatically captured barcode does not count as a manual photo.
    const reviewCapture = capturedImages.every((image) => image.imageRole === 'barcode');
    const currentCamera = camera.current;
    const shot = Date.now();
    activeCapture.current = shot;
    setBusy(true);
    setError(undefined);
    try {
      const appTimestamp = toLocalIsoTimestamp(new Date(shot));
      const showPreview = (image: CameraPreviewImage) => {
        if (activeCapture.current === shot) setQuickPreview(image);
      };
      const photoPromise = captureShelfPhoto(
        photoOutput,
        canUseFlash && device?.hasFlash ? flash : 'off',
        captureOrientation,
        reviewCapture && device?.supportsPreviewImage
          ? { onPreviewImageAvailable: showPreview }
          : {}
      );
      if (reviewCapture && Platform.OS === 'android' && !device?.supportsPreviewImage) {
        void currentCamera.takeSnapshot().then(showPreview).catch(() => undefined);
      }
      const photo = await photoPromise;
      if (activeCapture.current !== shot) return;
      if (!orientationSelected) {
        setOrientation(captureOrientation);
        if (captureOrientation === 'landscape') {
          Orientation.lockToLandscape();
        } else {
          Orientation.lockToPortrait();
        }
      }
      const captureMetadata = {
        appTimestamp,
        width: photo.width,
        height: photo.height,
        zoomLevel: 1,
        landscapePitchBaseline: alignment.landscapePitchBaseline,
        direction: captureDirection,
        overlapValues: {
          left: captureDirection === 'right' ? 1 : 0,
          right: captureDirection === 'left' ? 1 : 0,
          top: captureDirection === 'down' ? 1 : 0,
          bottom: 0,
        } as const,
      };
      if (reviewCapture) {
        setImage(photo.imageUri, captureMetadata);
        goToStep('crop');
      } else {
        await ensureCapturedPhotoExifOrientation(
          photo.imageUri,
          captureOrientation,
          photo.width,
          photo.height
        );
        if (activeCapture.current !== shot) return;
        setImage(photo.imageUri, captureMetadata);
        saveCurrentImage({
          imageUri: photo.imageUri,
          captureMetadata,
          orientation: captureOrientation,
        });
      }
    } catch (captureError) {
      if (activeCapture.current !== shot) return;
      setError(
        captureError instanceof Error &&
          captureError.message.includes('orientation')
          ? captureError.message
          : 'Capture failed. Check camera availability and try again.'
      );
    } finally {
      if (activeCapture.current === shot) {
        activeCapture.current = null;
        setQuickPreview(undefined);
        setBusy(false);
      }
    }
  };

  const closeCamera = () => {
    Orientation.unlockAllOrientations();
    if (onClose) {
      onClose();
    } else {
      goToStep('camera');
    }
  };

  const uploadImages = async () => {
    console.info('[IR SDK][Camera] Upload pressed', {
      capturedImageCount: capturedImages.length,
      requiredImageCount,
      hasFinishHandler: Boolean(onFinish),
      captureMode: metadata.captureMode || 'standard',
    });
    if (!canUpload || !onFinish) {
      setError(
        !canUpload
          ? isProductFrontBackCapture && !hasBarcodeImage
            ? 'Barcode photo is missing. Scan the product barcode again.'
            : 'Capture the product facing image before uploading.'
          : 'Upload handler is unavailable.'
      );
      return;
    }
    try {
      setError(undefined);
      setUploading(true);
      await onFinish();
      console.info('[IR SDK][Camera] Upload flow completed');
    } catch (uploadError) {
      console.error('[IR SDK][Camera] Upload flow failed', uploadError);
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
    (directionRequired
      ? 'Select the direction for the next image.'
      : !hasRequestedCamera && device
      ? 'Rear camera unavailable — using the available camera.'
      : alignmentInstruction(
          alignment.horizontalGuidance,
          alignment.verticalGuidance
        ));

  const cameraPreview =
    hasPermission && device ? (
      <Camera
        ref={camera}
        style={[
          StyleSheet.absoluteFill,
          isLandscape && { right: landscapeCameraRight },
        ]}
        device={device}
        implementationMode="compatible"
        onLayout={({ nativeEvent: { layout } }) => {
          if (!isLandscape) return;
          setCameraViewport((current) =>
            current?.landscape &&
            current.width === layout.width &&
            current.height === layout.height
              ? current
              : {
                  width: layout.width,
                  height: layout.height,
                  landscape: true,
                }
          );
        }}
        outputs={outputs}
        isActive
        onPreviewStarted={() => {
          setCameraReady(true);
        }}
        torchMode={canUseFlash && device.hasTorch && flash === 'on' ? 'on' : 'off'}
        // Keep the complete scene visible in landscape to match Crop & Review.
        resizeMode={isLandscape ? 'contain' : 'cover'}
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

  const capturedPreview = quickPreview && (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        styles.capturedPreview,
        isLandscape && { right: landscapeCameraRight },
      ]}
      onLayout={() => {
        if (activeCapture.current !== null) {
          console.info('[IR SDK][Camera] Preview performance', {
            preview: 'early-photo',
            shutterToPreviewLayoutMs: Date.now() - activeCapture.current,
          });
        }
      }}
    >
      <NativeNitroImage
        image={quickPreview}
        resizeMode={isLandscape ? 'contain' : 'cover'}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );

  if (isLandscape) {
    return (
      <View style={styles.landscapePage}>
        {cameraPreview}
        {capturedPreview}
        {overlapGuide}
        <CameraOverlay
          alignment={alignment}
          orientation={captureOrientation}
          showDirections={Boolean(previousImageUri) && !isProductFrontBackCapture}
          selectedDirection={captureDirection}
          flowLocked={captureFlowLocked}
          onDirectionPress={(direction) => {
            if (!activeCapture.current) setCaptureDirection(direction);
          }}
          gridBounds={{
            left: landscapeVisiblePreviewLeft,
            top: landscapePreviewTop,
            width: landscapeVisiblePreviewWidth,
            height: landscapePreviewHeight,
          }}
        />
        {!!metadata.barcode && (
          <View
            pointerEvents="none"
            style={[styles.barcodeBadge, styles.landscapeBarcodeBadge, { top: 16 + insets.top }]}
          >
            <Text style={styles.barcodeLabel}>BARCODE</Text>
            <Text style={styles.barcodeValue}>{metadata.barcode}</Text>
            {!!captureGuide && <Text style={styles.captureGuideText}>{captureGuide}</Text>}
          </View>
        )}

        <View
          style={[
            styles.landscapeTopBar,
            { top: 16 + insets.top, left: 18 + insets.left },
          ]}
        >
          <Pressable
            accessibilityLabel="Close camera"
            onPress={closeCamera}
            style={styles.landscapeClose}
          >
            <Text style={styles.landscapeCloseText}>×</Text>
          </Pressable>
          <View style={styles.landscapeMeta}>
            <Text numberOfLines={1} style={styles.metaText}>
              {metadata.storeName}
            </Text>
            <Text numberOfLines={1} style={styles.metaSubtext}>
              {metadata.shelfType} · Photo {metadata.imageCounter}
            </Text>
          </View>
        </View>

        <Text
          numberOfLines={2}
          style={[
            styles.landscapeInstruction,
            { bottom: 20 + insets.bottom },
          ]}
        >
          {instruction}
        </Text>

        <View
          style={[
            styles.landscapeControls,
            {
              right: landscapeControlsRight,
              top: insets.top,
              bottom: insets.bottom,
            },
          ]}
        >
          <Pressable
            accessibilityLabel="Toggle flash"
            disabled={!canUseFlash}
            onPress={toggleFlash}
            style={[styles.landscapeFlash, !canUseFlash && styles.disabled]}
          >
            <Text style={styles.landscapeFlashIcon}>ϟ</Text>
            <Text style={styles.landscapeFlashMode}>
              {flash === 'on' ? 'ON' : 'OFF'}
            </Text>
          </Pressable>
          <Pressable
            disabled={!device || !cameraReady || busy || wrongOrientation || directionRequired}
            accessibilityLabel="Capture photo"
            onPress={capture}
            style={[
              styles.landscapeShutterRing,
              (!device || !cameraReady || busy || wrongOrientation || directionRequired) &&
                styles.disabled,
            ]}
          >
            <View style={styles.landscapeShutter}>
              {busy && <ActivityIndicator color="#168fbe" />}
            </View>
          </Pressable>
          {capturedImages.length > 0 ? (
            <Pressable
              accessibilityLabel={`View ${capturedImages.length} captured images`}
              onPress={() => {
                if (!activeCapture.current) goToStep('review');
              }}
              style={[styles.galleryButton, styles.landscapeGalleryButton]}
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
            <View style={styles.landscapeSideControl} />
          )}
          {canUpload && onFinish ? (
            <Pressable
              accessibilityLabel={`Upload ${capturedImages.length} captured images`}
              disabled={uploading || busy}
              hitSlop={12}
              onPress={uploadImages}
              style={[
                styles.cameraUploadButton,
                styles.landscapeUploadButton,
                (uploading || busy) && styles.disabled,
              ]}
            >
              {uploading ? (
                <ActivityIndicator color="#fff" size="small" />
              ) : (
                <View style={styles.landscapeUploadIconCircle}>
                  <Text style={styles.cameraUploadIcon}>↑</Text>
                </View>
              )}
              <Text style={styles.cameraUploadLabel}>
                {uploading ? 'Uploading' : 'Upload'}
              </Text>
            </Pressable>
          ) : (
            <View style={styles.landscapeSideControl} />
          )}
        </View>

        {wrongOrientation && (
          <View style={styles.orientationScrim}>
            <View style={styles.orientationDialog}>
              <View style={styles.warningIconWrap}>
                <Text style={styles.warningIcon}>↻</Text>
              </View>
              <Text style={styles.warningEyebrow}>ORIENTATION REQUIRED</Text>
              <Text style={styles.warningTitle}>Wrong Device Orientation</Text>
              <Text style={styles.warningBody}>
                Please hold your phone in landscape mode before capturing an
                image.
              </Text>
              <View style={styles.modeBadge}>
                <Text style={styles.modeBadgeText}>
                  Landscape Mode Required
                </Text>
              </View>
            </View>
          </View>
        )}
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
        {capturedPreview}
        {overlapGuide}
        <CameraOverlay
          alignment={alignment}
          orientation={captureOrientation}
          showDirections={Boolean(previousImageUri) && !isProductFrontBackCapture}
          selectedDirection={captureDirection}
          flowLocked={captureFlowLocked}
          onDirectionPress={(direction) => {
            if (!activeCapture.current) setCaptureDirection(direction);
          }}
        />
        {!!metadata.barcode && (
          <View pointerEvents="none" style={styles.barcodeBadge}>
            <Text style={styles.barcodeLabel}>BARCODE</Text>
            <Text style={styles.barcodeValue}>{metadata.barcode}</Text>
            {!!captureGuide && <Text style={styles.captureGuideText}>{captureGuide}</Text>}
          </View>
        )}
      </View>
      <View
        style={[
          styles.controls,
          {
            height: 135 + insets.bottom,
            paddingBottom: insets.bottom,
          },
        ]}
      >
        {capturedImages.length > 0 ? (
          <Pressable
            accessibilityLabel={`View ${capturedImages.length} captured images`}
            onPress={() => {
                if (!activeCapture.current) goToStep('review');
              }}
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
            disabled={!device || !cameraReady || busy || wrongOrientation || directionRequired}
            accessibilityLabel="Capture photo"
            onPress={capture}
            style={[
              styles.shutterRing,
              (!device || !cameraReady || busy || wrongOrientation || directionRequired) &&
                styles.disabled,
            ]}
          >
            <View style={styles.shutter}>
              {busy && <ActivityIndicator color="#111" />}
            </View>
          </Pressable>
        </View>
        {canUpload && onFinish ? (
          <Pressable
            accessibilityLabel={`Upload ${capturedImages.length} captured images`}
            disabled={uploading || busy}
            hitSlop={12}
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
            <View style={styles.warningIconWrap}>
              <Text style={styles.warningIcon}>↻</Text>
            </View>
            <Text style={styles.warningEyebrow}>ORIENTATION REQUIRED</Text>
            <Text style={styles.warningTitle}>Wrong Device Orientation</Text>
            <Text style={styles.warningBody}>
              Please hold your phone in {orientation} mode before capturing an
              image.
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
  capturedPreview: {
    backgroundColor: '#000',
    overflow: 'hidden',
    zIndex: 14,
  },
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
  metaText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  metaSubtext: { color: '#d8d8d8', fontSize: 11, marginTop: 2 },
  preview: { flex: 1, overflow: 'hidden', minHeight: 360 },
  barcodeBadge: {
    position: 'absolute',
    top: 14,
    alignSelf: 'center',
    zIndex: 16,
    elevation: 16,
    minWidth: 180,
    maxWidth: '72%',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: 'rgba(0, 0, 0, 0.68)',
    alignItems: 'center',
  },
  landscapeBarcodeBadge: {
    left: '38%',
    right: '38%',
    maxWidth: undefined,
  },
  barcodeLabel: {
    color: '#b7dff0',
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1.2,
  },
  barcodeValue: {
    color: '#fff',
    fontSize: 17,
    fontWeight: '800',
    letterSpacing: 1,
    marginTop: 1,
  },
  captureGuideText: {
    color: '#ffe66d',
    fontSize: 12,
    fontWeight: '800',
    marginTop: 4,
    textAlign: 'center',
  },
  overlapGuide: {
    position: 'absolute',
    overflow: 'hidden',
    zIndex: 2,
  },
  landscapeOverlapClip: {
    position: 'absolute',
    overflow: 'hidden',
    zIndex: 2,
  },
  overlapGuideImage: {
    position: 'absolute',
    opacity: 0.7,
  },
  overlapGuideBoundaryRight: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    width: 2,
    backgroundColor: 'rgba(255, 213, 0, 0.95)',
  },
  overlapGuideBoundaryLeft: {
    position: 'absolute',
    top: 0,
    left: 0,
    bottom: 0,
    width: 2,
    backgroundColor: 'rgba(255, 213, 0, 0.95)',
  },
  overlapGuideBoundaryBottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 2,
    backgroundColor: 'rgba(255, 213, 0, 0.95)',
  },
  overlapGuideLabel: {
    position: 'absolute',
    top: 18,
    left: 8,
    right: 8,
  },
  overlapGuideLabelText: {
    color: '#FFE45C',
    fontSize: 10,
    fontWeight: '800',
    textAlign: 'center',
  },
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
    zIndex: 30,
    elevation: 30,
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
  orientationScrim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(4,15,24,.78)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    zIndex: 20,
  },
  orientationDialog: {
    backgroundColor: '#fff',
    borderRadius: 20,
    width: '78%',
    maxWidth: 340,
    paddingHorizontal: 20,
    paddingVertical: 16,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,.7)',
    elevation: 12,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
  },
  warningIconWrap: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#fff3df',
    borderWidth: 1,
    borderColor: '#ffd393',
    alignItems: 'center',
    justifyContent: 'center',
  },
  warningIcon: {
    fontSize: 29,
    lineHeight: 32,
    fontWeight: '700',
    color: '#ef8b00',
  },
  warningEyebrow: {
    marginTop: 9,
    color: '#168fbe',
    fontSize: 9,
    lineHeight: 12,
    fontWeight: '900',
    letterSpacing: 1.5,
  },
  warningTitle: {
    fontSize: 18,
    lineHeight: 23,
    fontWeight: '900',
    color: '#15384a',
    marginTop: 5,
    textAlign: 'center',
  },
  warningBody: {
    fontSize: 13,
    lineHeight: 18,
    color: '#5c6f79',
    textAlign: 'center',
    marginTop: 7,
    maxWidth: 290,
  },
  modeBadge: {
    marginTop: 12,
    borderRadius: 15,
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: '#168fbe',
  },
  modeBadgeText: {
    color: '#fff',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '900',
  },
  landscapePage: { flex: 1, backgroundColor: '#000', overflow: 'hidden' },
  landscapeTopBar: {
    position: 'absolute',
    left: 18,
    top: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  landscapeClose: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: 'rgba(0,0,0,.62)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  landscapeCloseText: {
    color: '#fff',
    fontSize: 34,
    fontWeight: '300',
    lineHeight: 36,
  },
  landscapeMeta: {
    maxWidth: 260,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 14,
    backgroundColor: 'rgba(0,0,0,.58)',
  },
  landscapeInstruction: {
    position: 'absolute',
    alignSelf: 'center',
    bottom: 20,
    maxWidth: '55%',
    color: '#fff',
    backgroundColor: 'rgba(0,0,0,.62)',
    borderRadius: 22,
    paddingHorizontal: 16,
    paddingVertical: 10,
    fontSize: 14,
    textAlign: 'center',
  },
  landscapeControls: {
    position: 'absolute',
    right: 20,
    top: 0,
    bottom: 0,
    width: 76,
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingVertical: 18,
    zIndex: 30,
    elevation: 30,
  },
  landscapeFlash: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: 'rgba(0,0,0,.62)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  landscapeFlashIcon: {
    color: '#fff',
    fontSize: 25,
    fontWeight: '800',
    lineHeight: 27,
  },
  landscapeFlashMode: {
    position: 'absolute',
    right: 2,
    top: 5,
    color: '#fff',
    fontSize: 8,
    fontWeight: '900',
  },
  landscapeShutterRing: {
    width: 72,
    height: 72,
    borderRadius: 36,
    borderWidth: 4,
    borderColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,.18)',
  },
  landscapeShutter: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  landscapeGalleryButton: { width: 50, height: 50, borderRadius: 10 },
  landscapeUploadButton: { width: 54, height: 54, borderRadius: 15 },
  landscapeUploadIconCircle: {
    width: 25,
    height: 25,
    borderRadius: 13,
    borderWidth: 1.5,
    borderColor: '#fff',
    backgroundColor: 'rgba(255,255,255,.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  landscapeSideControl: { width: 50, height: 50 },
});
