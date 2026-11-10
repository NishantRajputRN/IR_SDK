import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ensureCapturedPhotoExifOrientation } from '../camera/capture';
import { useAudit } from '../context/AuditContext';
import { imageProcessing } from '../native/ImageProcessing';
import type { ShelfPoint } from '../types/audit';

const INITIAL_POINTS: [ShelfPoint, ShelfPoint, ShelfPoint, ShelfPoint] = [
  { x: 2, y: 2 },
  { x: 98, y: 2 },
  { x: 98, y: 98 },
  { x: 2, y: 98 },
];

function PolygonEdge({
  from,
  to,
  canvasSize,
}: {
  from: ShelfPoint;
  to: ShelfPoint;
  canvasSize: { width: number; height: number };
}) {
  const x1 = (from.x / 100) * canvasSize.width;
  const y1 = (from.y / 100) * canvasSize.height;
  const x2 = (to.x / 100) * canvasSize.width;
  const y2 = (to.y / 100) * canvasSize.height;
  const length = Math.hypot(x2 - x1, y2 - y1);
  const angle = `${Math.atan2(y2 - y1, x2 - x1)}rad`;
  return (
    <View
      pointerEvents="none"
      style={[
        styles.polygonEdge,
        {
          left: (x1 + x2 - length) / 2,
          top: (y1 + y2) / 2 - 1.5,
          width: length,
          transform: [{ rotate: angle }],
        },
      ]}
    />
  );
}

export function CropScreen() {
  const insets = useSafeAreaInsets();
  const {
    imageUri: uri,
    blur,
    captureMetadata,
    orientation,
    setCrop,
    setBlur,
    saveCurrentImage,
    goToStep,
    capturedImages,
    showOverlapGuide,
  } = useAudit();
  const [points, setPoints] = useState(INITIAL_POINTS);
  const [zoom, setZoom] = useState(1);
  const [checking, setChecking] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [isBlurry, setIsBlurry] = useState(false);
  const [cropChecked, setCropChecked] = useState(false);
  const [message, setMessage] = useState<string>();
  const [canvasSize, setCanvasSize] = useState({ width: 1, height: 1 });
  const [imageSize, setImageSize] = useState({ width: 1, height: 1 });
  const [imageLoaded, setImageLoaded] = useState(false);
  const [previousImageSize, setPreviousImageSize] = useState({
    width: 1,
    height: 1,
  });
  const { width, height } = useWindowDimensions();
  const isLandscape = width > height;
  const previousImageUri = capturedImages[capturedImages.length - 1]?.imageUri;
  const panoramaPreviewHeight = isLandscape ? 92 : 118;
  const previousPreviewWidth =
    (previousImageSize.width / previousImageSize.height) *
    panoramaPreviewHeight;
  const currentFullPreviewWidth =
    (imageSize.width / imageSize.height) * panoramaPreviewHeight;
  const currentVisiblePreviewWidth = currentFullPreviewWidth * 0.8;
  const pointsRef = useRef(points);
  const gestureStartPoint = useRef<ShelfPoint>({ x: 0, y: 0 });
  const pendingDragFrame = useRef<number | null>(null);
  const pendingDragPoint = useRef<{
    index: number;
    point: ShelfPoint;
  } | null>(null);
  const imageFrame = useMemo(() => {
    const canvasRatio = canvasSize.width / canvasSize.height;
    const imageRatio = imageSize.width / imageSize.height;
    if (imageRatio > canvasRatio) {
      const frameHeight = canvasSize.width / imageRatio;
      return {
        left: 0,
        top: (canvasSize.height - frameHeight) / 2,
        width: canvasSize.width,
        height: frameHeight,
      };
    }
    const frameWidth = canvasSize.height * imageRatio;
    return {
      left: (canvasSize.width - frameWidth) / 2,
      top: 0,
      width: frameWidth,
      height: canvasSize.height,
    };
  }, [canvasSize, imageSize]);

  useEffect(() => {
    pointsRef.current = points;
  }, [points]);

  useEffect(
    () => () => {
      if (pendingDragFrame.current !== null) {
        cancelAnimationFrame(pendingDragFrame.current);
      }
    },
    []
  );

  useEffect(() => {
    let active = true;
    if (!uri) {
      goToStep('camera');
      return;
    }
    Image.getSize(
      uri,
      (imageWidth, imageHeight) =>
        setImageSize({ width: imageWidth, height: imageHeight }),
      () => setImageSize({ width: 1, height: 1 })
    );
    setImageLoaded(false);
    setPoints(INITIAL_POINTS);
    setChecking(true);
    setMessage('Checking image quality…');
    imageProcessing
      .analyzeBlur(uri)
      .then((result) => {
        if (!active) return;
        setBlur(result);
        setIsBlurry(result.isBlurry);
        setMessage(
          result.isBlurry
            ? 'Photo may be blurred. Retake for better quality.'
            : 'Adjust the corners if required.'
        );
      })
      .catch(() => {
        if (active) {
          setPoints(INITIAL_POINTS);
          setMessage('Adjust the four corners around the shelf.');
        }
      })
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [goToStep, setBlur, uri]);

  // Start EXIF writing after the preview is displayed and its first quality
  // analysis has finished, so it can run while the user adjusts the crop.
  useEffect(() => {
    if (
      !uri ||
      !imageLoaded ||
      checking ||
      !captureMetadata?.width ||
      !captureMetadata?.height
    ) {
      return;
    }
    void ensureCapturedPhotoExifOrientation(
      uri,
      orientation,
      captureMetadata.width,
      captureMetadata.height
    ).catch((error) => {
      console.warn('[IR SDK][Camera] Background EXIF update failed', error);
    });
  }, [
    captureMetadata?.height,
    captureMetadata?.width,
    checking,
    imageLoaded,
    orientation,
    uri,
  ]);

  useEffect(() => {
    if (!previousImageUri) return;
    Image.getSize(
      previousImageUri,
      (imageWidth, imageHeight) =>
        setPreviousImageSize({ width: imageWidth, height: imageHeight }),
      () => setPreviousImageSize({ width: 1, height: 1 })
    );
  }, [previousImageUri]);

  const pointResponders = useMemo(
    () =>
      [0, 1, 2, 3].map((pointIndex) =>
        PanResponder.create({
          onStartShouldSetPanResponder: () => true,
          onMoveShouldSetPanResponder: () => true,
          onPanResponderGrant: () => {
            gestureStartPoint.current = pointsRef.current[pointIndex]!;
            setCropChecked(false);
          },
          onPanResponderMove: (_event, gesture) => {
            const start = gestureStartPoint.current;
            const dx = (gesture.dx / imageFrame.width) * 100;
            const dy = (gesture.dy / imageFrame.height) * 100;
            pendingDragPoint.current = {
              index: pointIndex,
              point: {
                x: Math.max(0, Math.min(100, start.x + dx)),
                y: Math.max(0, Math.min(100, start.y + dy)),
              },
            };
            if (pendingDragFrame.current === null) {
              pendingDragFrame.current = requestAnimationFrame(() => {
                pendingDragFrame.current = null;
                const pending = pendingDragPoint.current;
                if (!pending) return;
                const updated = [...pointsRef.current] as typeof points;
                updated[pending.index] = pending.point;
                pointsRef.current = updated;
                setPoints(updated);
              });
            }
          },
          onPanResponderTerminationRequest: () => false,
        })
      ),
    [imageFrame.height, imageFrame.width]
  );

  const applyCropAndCheck = async (useBlurryImage = false) => {
    if (!uri || processing) return;
    try {
      setProcessing(true);
      setMessage('Saving crop coordinates and checking image quality…');
      const xs = points.map(({ x }) => x);
      const ys = points.map(({ y }) => y);
      const left = Math.min(...xs);
      const top = Math.min(...ys);
      const crop = {
        x: left / 100,
        y: top / 100,
        width: (Math.max(...xs) - left) / 100,
        height: (Math.max(...ys) - top) / 100,
      };
      setCrop(crop);
      // The initial quality pass already analyzed this same unchanged image.
      // Reuse it instead of decoding the full-resolution photo a second time.
      const blurResult = blur ?? (await imageProcessing.analyzeBlur(uri));
      if (!blur) setBlur(blurResult);
      setIsBlurry(blurResult.isBlurry);
      setCropChecked(true);
      if (blurResult.isBlurry && !useBlurryImage) {
        setMessage('Photo may be blurred. Retake or use it anyway.');
      } else {
        await ensureCapturedPhotoExifOrientation(
          uri,
          orientation,
          captureMetadata?.width ?? imageSize.width,
          captureMetadata?.height ?? imageSize.height
        );
        setMessage(undefined);
        saveCurrentImage({ imageUri: uri, crop, blur: blurResult });
      }
    } catch (error) {
      console.error('IR SDK crop-coordinate save failed:', error);
      setMessage('Unable to save crop coordinates. Please try again.');
    } finally {
      setProcessing(false);
    }
  };

  const useBlurryImageAnyway = async () => {
    if (!uri || processing) return;
    try {
      setProcessing(true);
      setMessage('Finishing image metadata…');
      await ensureCapturedPhotoExifOrientation(
        uri,
        orientation,
        captureMetadata?.width ?? imageSize.width,
        captureMetadata?.height ?? imageSize.height
      );
      saveCurrentImage();
    } catch (error) {
      console.error('[IR SDK][Camera] Could not finish EXIF update', error);
      setMessage('Unable to save image orientation. Please retry.');
    } finally {
      setProcessing(false);
    }
  };

  const hideLandscapeCornerHint =
    isLandscape &&
    (message === 'Adjust the corners if required.' ||
      message === 'Adjust the four corners around the shelf.');

  return (
    <View style={[styles.page, isLandscape && styles.landscapePage]}>
      {!isLandscape && (
        <View style={styles.header}>
          <View style={styles.headerSpacer} />
          <Text style={styles.title}>Crop &amp; Review</Text>
          <Pressable
            accessibilityLabel="Retake image"
            onPress={() => goToStep('camera')}
          >
            <Text style={styles.close}>×</Text>
          </Pressable>
        </View>
      )}

      {showOverlapGuide && previousImageUri && uri && (
        <View style={styles.panoramaPreviewSection}>
          <Text style={styles.panoramaPreviewTitle}>
            ALIGNMENT PREVIEW · CURRENT IMAGE LEFT 20% CROPPED
          </Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator
            contentContainerStyle={styles.panoramaPreviewContent}
          >
            <Image
              source={{ uri: previousImageUri }}
              resizeMode="stretch"
              fadeDuration={0}
              style={{
                width: previousPreviewWidth,
                height: panoramaPreviewHeight,
              }}
            />
            <View
              style={[
                styles.currentPanoramaClip,
                {
                  width: currentVisiblePreviewWidth,
                  height: panoramaPreviewHeight,
                },
              ]}
            >
              <Image
                source={{ uri }}
                resizeMode="stretch"
                fadeDuration={0}
                style={[
                  styles.currentPanoramaImage,
                  {
                    left: -currentFullPreviewWidth * 0.2,
                    width: currentFullPreviewWidth,
                    height: panoramaPreviewHeight,
                  },
                ]}
              />
              <View style={styles.panoramaJoinLine} />
            </View>
          </ScrollView>
        </View>
      )}

      <View
        style={[styles.canvas, isLandscape && styles.landscapeCanvas]}
        onLayout={({ nativeEvent }) => setCanvasSize(nativeEvent.layout)}
      >
        <View
          style={[
            styles.imageFrame,
            imageFrame,
            { transform: [{ scale: zoom }] },
          ]}
        >
          <Image
            source={uri ? { uri } : undefined}
            style={styles.image}
            resizeMode="stretch"
            resizeMethod="scale"
            fadeDuration={0}
            onLoad={() => {
              setImageLoaded(true);
              const startedAt = Date.parse(captureMetadata?.appTimestamp ?? '');
              if (Number.isFinite(startedAt)) {
                console.info('[IR SDK][Camera] Preview performance', {
                  preview: 'full-photo',
                  shutterToPreviewMs: Date.now() - startedAt,
                });
              }
            }}
          />
          <View pointerEvents="none" style={styles.grid}>
            <View style={[styles.gridV, styles.gridV1]} />
            <View style={[styles.gridV, styles.gridV2]} />
            <View style={[styles.gridH, styles.gridH1]} />
            <View style={[styles.gridH, styles.gridH2]} />
          </View>
          {[0, 1, 2, 3].map((index) => (
            <PolygonEdge
              key={`edge-${index}`}
              from={points[index]!}
              to={points[(index + 1) % 4]!}
              canvasSize={imageFrame}
            />
          ))}
          {points.map((point, index) => (
            <View
              key={`corner-${index}`}
              {...pointResponders[index]!.panHandlers}
              style={[
                styles.polygonTouchArea,
                {
                  left: `${point.x}%`,
                  top: `${point.y}%`,
                },
              ]}
            >
              <View
                style={[
                  styles.polygonHandle,
                  isLandscape && styles.landscapePolygonHandle,
                ]}
              />
            </View>
          ))}
        </View>
      </View>

      {(message || checking || processing) && !hideLandscapeCornerHint && (
        <View
          pointerEvents="none"
          style={[
            styles.blurStatus,
            isLandscape && styles.landscapeBlurStatus,
            isBlurry ? styles.blurWarning : styles.checkingStatus,
          ]}
        >
          {checking || processing ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.statusIcon}>⚠</Text>
          )}
          {message && <Text style={styles.statusText}>{message}</Text>}
        </View>
      )}

      <View
        style={[
          styles.zoomRow,
          isLandscape && styles.landscapeZoomRow,
          isLandscape && { right: insets.right },
        ]}
      >
        <Pressable
          onPress={() => setZoom((value) => Math.max(1, value - 0.15))}
          style={[styles.zoomButton, isLandscape && styles.landscapeZoomButton]}
        >
          <Text style={styles.zoomButtonText}>−</Text>
        </Pressable>
        <Text style={styles.zoomText}>{zoom.toFixed(1)}×</Text>
        <Pressable
          onPress={() => setZoom((value) => Math.min(3, value + 0.15))}
          style={[styles.zoomButton, isLandscape && styles.landscapeZoomButton]}
        >
          <Text style={styles.zoomButtonText}>+</Text>
        </Pressable>
      </View>

      <View
        style={[
          styles.actions,
          isLandscape
            ? [styles.landscapeActions, { right: insets.right }]
            : {
                height: 90 + insets.bottom,
                paddingBottom: insets.bottom,
              },
        ]}
      >
        <Pressable
          disabled={processing}
          onPress={() => goToStep('camera')}
          style={[styles.action, isLandscape && styles.landscapeAction]}
        >
          <Text
            style={[
              styles.actionIcon,
              isLandscape && styles.landscapeActionIcon,
            ]}
          >
            ↩
          </Text>
          <Text
            style={[
              styles.actionText,
              isLandscape && styles.landscapeActionText,
            ]}
          >
            Retake
          </Text>
        </Pressable>
        {isBlurry && !checking ? (
          <Pressable
            disabled={processing}
            onPress={() => {
              if (cropChecked) {
                void useBlurryImageAnyway();
                return;
              }
              void applyCropAndCheck(true);
            }}
            style={[styles.action, isLandscape && styles.landscapeAction]}
          >
            <Text
              style={[
                styles.actionIcon,
                isLandscape && styles.landscapeActionIcon,
              ]}
            >
              ✓
            </Text>
            <Text
              style={[
                styles.actionText,
                isLandscape && styles.landscapeActionText,
              ]}
            >
              Use anyway
            </Text>
          </Pressable>
        ) : (
          <Pressable
            disabled={checking || processing}
            onPress={() => void applyCropAndCheck(false)}
            style={[styles.action, isLandscape && styles.landscapeAction]}
          >
            <Text
              style={[
                styles.actionIcon,
                isLandscape && styles.landscapeActionIcon,
              ]}
            >
              ✓
            </Text>
            <Text
              style={[
                styles.actionText,
                isLandscape && styles.landscapeActionText,
              ]}
            >
              {processing ? 'Checking' : 'Done'}
            </Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#000', paddingTop: 36 },
  header: {
    height: 96,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
  },
  headerSpacer: { width: 42 },
  title: { color: '#fff', fontSize: 21, fontWeight: '600' },
  close: { color: '#fff', fontSize: 48, fontWeight: '200' },
  canvas: { flex: 1, overflow: 'hidden', backgroundColor: '#080808' },
  imageFrame: { position: 'absolute', overflow: 'visible' },
  image: { height: '100%', width: '100%' },
  polygonEdge: {
    position: 'absolute',
    height: 3,
    borderRadius: 2,
    backgroundColor: '#168fef',
    shadowColor: '#000',
    shadowOpacity: 0.5,
    shadowRadius: 2,
    elevation: 5,
  },
  polygonTouchArea: {
    position: 'absolute',
    width: 52,
    height: 52,
    marginLeft: -26,
    marginTop: -26,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 8,
  },
  polygonHandle: {
    width: 25,
    height: 25,
    borderRadius: 13,
    backgroundColor: 'rgba(255,255,255,.72)',
    borderWidth: 4,
    borderColor: '#168fef',
  },
  crop: { position: 'absolute', borderWidth: 2, borderColor: '#fff' },
  panoramaPreviewSection: {
    paddingHorizontal: 10,
    paddingBottom: 8,
    backgroundColor: '#111',
  },
  panoramaPreviewTitle: {
    marginBottom: 5,
    color: '#FFE45C',
    fontSize: 10,
    fontWeight: '800',
    textAlign: 'center',
  },
  panoramaPreviewContent: {
    overflow: 'hidden',
    borderRadius: 8,
    backgroundColor: '#000',
  },
  currentPanoramaClip: {
    overflow: 'hidden',
    backgroundColor: '#000',
  },
  currentPanoramaImage: {
    position: 'absolute',
    top: 0,
  },
  panoramaJoinLine: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: 2,
    backgroundColor: '#FFD500',
  },
  resizeTouchArea: {
    position: 'absolute',
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resizeHandle: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#fff',
    borderWidth: 3,
    borderColor: '#ff6b00',
  },
  topLeftHandle: { left: -22, top: -22 },
  topRightHandle: { right: -22, top: -22 },
  bottomLeftHandle: { left: -22, bottom: -22 },
  bottomRightHandle: { right: -22, bottom: -22 },
  grid: { ...StyleSheet.absoluteFill },
  gridV: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 1,
    backgroundColor: 'rgba(255,255,255,.65)',
  },
  gridV1: { left: '33.33%' },
  gridV2: { left: '66.66%' },
  gridH: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: 'rgba(255,255,255,.65)',
  },
  gridH1: { top: '33.33%' },
  gridH2: { top: '66.66%' },
  blurStatus: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
  },
  checkingStatus: { backgroundColor: 'rgba(40,40,40,0.58)' },
  blurWarning: { backgroundColor: '#b72032' },
  statusIcon: { color: '#fff', fontSize: 20, fontWeight: '800' },
  statusText: { color: '#fff', fontSize: 14, fontWeight: '600', flexShrink: 1 },
  zoomRow: {
    height: 62,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 18,
  },
  zoomButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#222',
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomButtonText: { color: '#fff', fontSize: 25 },
  zoomText: {
    color: '#fff',
    minWidth: 46,
    textAlign: 'center',
    fontWeight: '700',
  },
  actions: {
    height: 90,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#333',
  },
  action: { minWidth: 82, alignItems: 'center', gap: 4 },
  actionIcon: { color: '#fff', fontSize: 27 },
  actionText: { color: '#fff', fontSize: 14, fontWeight: '600' },
  landscapePage: { paddingTop: 0 },
  landscapeCanvas: { marginRight: 92 },
  landscapeBlurStatus: {
    position: 'absolute',
    left: 0,
    right: 92,
    bottom: 0,
    minHeight: 32,
    paddingVertical: 4,
    backgroundColor: 'rgba(34,34,34,.9)',
    zIndex: 20,
  },
  landscapeZoomRow: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 92,
    height: 116,
    flexDirection: 'column-reverse',
    gap: 4,
    backgroundColor: 'rgba(0,0,0,.92)',
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: '#333',
    zIndex: 21,
  },
  landscapeZoomButton: { width: 34, height: 34, borderRadius: 17 },
  landscapeActions: {
    position: 'absolute',
    top: 116,
    right: 0,
    bottom: 0,
    width: 92,
    height: 'auto',
    flexDirection: 'column',
    justifyContent: 'space-evenly',
    borderTopWidth: 0,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: '#333',
    backgroundColor: 'rgba(0,0,0,.9)',
    zIndex: 20,
  },
  landscapeAction: {
    width: 92,
    minWidth: 0,
    minHeight: 58,
    justifyContent: 'center',
    gap: 2,
  },
  landscapeActionIcon: { fontSize: 24, lineHeight: 27 },
  landscapeActionText: { fontSize: 12, textAlign: 'center' },
  landscapePolygonHandle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 3,
  },
});
