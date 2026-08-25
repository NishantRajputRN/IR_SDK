import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useAudit } from '../context/AuditContext';
import { imageProcessing } from '../native/ImageProcessing';

const INITIAL_RECT = { x: 1, y: 1, width: 98, height: 98 };
const MIN_CROP_SIZE = 15;
type CropRectPercent = typeof INITIAL_RECT;
type ResizeCorner = 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight';

export function CropScreen() {
  const {
    imageUri: uri,
    setCrop,
    replaceImage,
    setBlur,
    saveCurrentImage,
    goToStep,
  } = useAudit();
  const [rect, setRect] = useState(INITIAL_RECT);
  const [zoom, setZoom] = useState(1);
  const [checking, setChecking] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [isBlurry, setIsBlurry] = useState(false);
  const [cropChecked, setCropChecked] = useState(false);
  const [message, setMessage] = useState<string>();
  const [canvasSize, setCanvasSize] = useState({ width: 1, height: 1 });
  const { width, height } = useWindowDimensions();
  const isLandscape = width > height;
  const rectRef = useRef<CropRectPercent>(INITIAL_RECT);
  const gestureStartRect = useRef<CropRectPercent>(INITIAL_RECT);

  useEffect(() => {
    rectRef.current = rect;
  }, [rect]);

  useEffect(() => {
    let active = true;
    if (!uri) {
      goToStep('camera');
      return;
    }
    setChecking(true);
    setMessage('Checking image sharpness…');
    imageProcessing
      .analyzeBlur(uri)
      .then((result) => {
        if (!active) return;
        setBlur(result);
        setIsBlurry(result.isBlurry);
        setMessage(
          result.isBlurry
            ? 'Photo may be blurred. Retake for better quality.'
            : undefined
        );
      })
      .catch(() => {
        if (active) setMessage('Sharpness check unavailable');
      })
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [goToStep, setBlur, uri]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          gestureStartRect.current = rectRef.current;
        },
        onPanResponderMove: (_, gesture) => {
          setCropChecked(false);
          const start = gestureStartRect.current;
          const dx = (gesture.dx / canvasSize.width) * 100;
          const dy = (gesture.dy / canvasSize.height) * 100;
          setRect({
            ...start,
            x: Math.max(0, Math.min(100 - start.width, start.x + dx)),
            y: Math.max(0, Math.min(100 - start.height, start.y + dy)),
          });
        },
      }),
    [canvasSize.height, canvasSize.width]
  );

  const resizeResponders = useMemo(() => {
    const createResizeResponder = (corner: ResizeCorner) =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          gestureStartRect.current = rectRef.current;
        },
        onPanResponderMove: (_, gesture) => {
          setCropChecked(false);
          const start = gestureStartRect.current;
          const dx = (gesture.dx / canvasSize.width) * 100;
          const dy = (gesture.dy / canvasSize.height) * 100;
          const right = start.x + start.width;
          const bottom = start.y + start.height;

          if (corner === 'topLeft') {
            const x = Math.max(
              0,
              Math.min(right - MIN_CROP_SIZE, start.x + dx)
            );
            const y = Math.max(
              0,
              Math.min(bottom - MIN_CROP_SIZE, start.y + dy)
            );
            setRect({ x, y, width: right - x, height: bottom - y });
          } else if (corner === 'topRight') {
            const newRight = Math.max(
              start.x + MIN_CROP_SIZE,
              Math.min(100, right + dx)
            );
            const y = Math.max(
              0,
              Math.min(bottom - MIN_CROP_SIZE, start.y + dy)
            );
            setRect({
              x: start.x,
              y,
              width: newRight - start.x,
              height: bottom - y,
            });
          } else if (corner === 'bottomLeft') {
            const x = Math.max(
              0,
              Math.min(right - MIN_CROP_SIZE, start.x + dx)
            );
            const newBottom = Math.max(
              start.y + MIN_CROP_SIZE,
              Math.min(100, bottom + dy)
            );
            setRect({
              x,
              y: start.y,
              width: right - x,
              height: newBottom - start.y,
            });
          } else {
            const newRight = Math.max(
              start.x + MIN_CROP_SIZE,
              Math.min(100, right + dx)
            );
            const newBottom = Math.max(
              start.y + MIN_CROP_SIZE,
              Math.min(100, bottom + dy)
            );
            setRect({
              x: start.x,
              y: start.y,
              width: newRight - start.x,
              height: newBottom - start.y,
            });
          }
        },
      });

    return {
      topLeft: createResizeResponder('topLeft'),
      topRight: createResizeResponder('topRight'),
      bottomLeft: createResizeResponder('bottomLeft'),
      bottomRight: createResizeResponder('bottomRight'),
    };
  }, [canvasSize.height, canvasSize.width]);

  const applyCropAndCheck = async () => {
    if (!uri || processing) return;
    try {
      setProcessing(true);
      setMessage('Applying crop and checking sharpness…');
      const crop = {
        x: rect.x / 100,
        y: rect.y / 100,
        width: rect.width / 100,
        height: rect.height / 100,
      };
      setCrop(crop);
      const processed = await imageProcessing.crop(uri, crop);
      replaceImage(processed);
      const blurResult = await imageProcessing.analyzeBlur(processed);
      setBlur(blurResult);
      setIsBlurry(blurResult.isBlurry);
      setCropChecked(true);
      if (blurResult.isBlurry) {
        setMessage('Photo may be blurred. Retake or use it anyway.');
      } else {
        setMessage(undefined);
        saveCurrentImage({ imageUri: processed, crop, blur: blurResult });
      }
    } catch {
      setMessage('Unable to process this image. Please retake it.');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <View style={[styles.page, isLandscape && styles.landscapePage]}>
      <View style={[styles.header, isLandscape && styles.landscapeHeader]}>
        <View style={styles.headerSpacer} />
        <Text style={[styles.title, isLandscape && styles.landscapeTitle]}>
          Crop &amp; Review
        </Text>
        <Pressable
          accessibilityLabel="Retake image"
          onPress={() => goToStep('camera')}
        >
          <Text style={[styles.close, isLandscape && styles.landscapeClose]}>
            ×
          </Text>
        </Pressable>
      </View>

      <View
        style={styles.canvas}
        onLayout={({ nativeEvent }) => setCanvasSize(nativeEvent.layout)}
      >
        <Image
          source={uri ? { uri } : undefined}
          style={[styles.image, { transform: [{ scale: zoom }] }]}
          resizeMode="contain"
        />
        <View
          {...panResponder.panHandlers}
          style={[
            styles.crop,
            {
              left: `${rect.x}%`,
              top: `${rect.y}%`,
              width: `${rect.width}%`,
              height: `${rect.height}%`,
            },
          ]}
        >
          <View style={styles.grid}>
            <View style={[styles.gridV, styles.gridV1]} />
            <View style={[styles.gridV, styles.gridV2]} />
            <View style={[styles.gridH, styles.gridH1]} />
            <View style={[styles.gridH, styles.gridH2]} />
          </View>
          <View
            {...resizeResponders.topLeft.panHandlers}
            style={[styles.resizeTouchArea, styles.topLeftHandle]}
          >
            <View style={styles.resizeHandle} />
          </View>
          <View
            {...resizeResponders.topRight.panHandlers}
            style={[styles.resizeTouchArea, styles.topRightHandle]}
          >
            <View style={styles.resizeHandle} />
          </View>
          <View
            {...resizeResponders.bottomLeft.panHandlers}
            style={[styles.resizeTouchArea, styles.bottomLeftHandle]}
          >
            <View style={styles.resizeHandle} />
          </View>
          <View
            {...resizeResponders.bottomRight.panHandlers}
            style={[styles.resizeTouchArea, styles.bottomRightHandle]}
          >
            <View style={styles.resizeHandle} />
          </View>
        </View>
      </View>

      {(message || checking || processing) && (
        <View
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

      <View style={[styles.zoomRow, isLandscape && styles.landscapeZoomRow]}>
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

      <View style={[styles.actions, isLandscape && styles.landscapeActions]}>
        <Pressable
          disabled={processing}
          onPress={() => {
            setRect(INITIAL_RECT);
            setZoom(1);
            setCropChecked(false);
          }}
          style={[styles.action, isLandscape && styles.landscapeAction]}
        >
          <Text
            style={[
              styles.actionIcon,
              isLandscape && styles.landscapeActionIcon,
            ]}
          >
            ↶
          </Text>
          <Text
            style={[
              styles.actionText,
              isLandscape && styles.landscapeActionText,
            ]}
          >
            Reset
          </Text>
        </Pressable>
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
        {isBlurry && cropChecked && !checking ? (
          <Pressable
            disabled={processing}
            onPress={() => saveCurrentImage()}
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
            onPress={applyCropAndCheck}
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
  canvas: { flex: 1, overflow: 'hidden', backgroundColor: '#111' },
  image: { height: '100%', width: '100%' },
  crop: { position: 'absolute', borderWidth: 2, borderColor: '#fff' },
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
  checkingStatus: { backgroundColor: '#282828' },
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
  landscapeHeader: { height: 58, paddingHorizontal: 20 },
  landscapeTitle: { fontSize: 18 },
  landscapeClose: { fontSize: 38, lineHeight: 40 },
  landscapeBlurStatus: { minHeight: 34, paddingVertical: 4 },
  landscapeZoomRow: { height: 46, gap: 14 },
  landscapeZoomButton: { width: 32, height: 32, borderRadius: 16 },
  landscapeActions: { height: 62 },
  landscapeAction: { minWidth: 72, gap: 0 },
  landscapeActionIcon: { fontSize: 22, lineHeight: 24 },
  landscapeActionText: { fontSize: 12 },
});
