import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  ActivityIndicator,
  Image,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAudit } from '../context/AuditContext';
import { imageProcessing, SHELF_PANORAMA_MIN_OVERLAP_PERCENT } from '../native/ImageProcessing';

export function ReviewScreen() {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const landscape = width > height;
  const { capturedImages, goToStep, metadata, onClose, undoLastCapture } = useAudit();
  const [selectedIndex, setSelectedIndex] = useState(
    Math.max(0, capturedImages.length - 1)
  );
  const [message, setMessage] = useState<string>();
  const [stitching, setStitching] = useState(false);
  useEffect(() => {
    if (!message || stitching) return;
    const timeout = setTimeout(() => setMessage(undefined), 5000);
    return () => clearTimeout(timeout);
  }, [message, stitching]);
  const [panoramaUri, setPanoramaUri] = useState<string>();
  const [showPanorama, setShowPanorama] = useState(false);
  const [showUndoDialog, setShowUndoDialog] = useState(false);
  const stitchInProgress = useRef(false);
  const autoPreviewStarted = useRef(false);
  const canPreviewPanorama = Platform.OS === 'android' &&
    metadata.shelfType === 'shelf' && capturedImages.length > 1;
  const displayedUri = showPanorama ? panoramaUri : capturedImages[selectedIndex]?.imageUri;
  const photoCount = capturedImages.length;
  const [zoom, setZoom] = useState({ scale: 1, x: 0, y: 0 });
  const zoomRef = useRef(zoom);
  const viewport = useRef({ width: 0, height: 0 });
  useEffect(() => {
    zoomRef.current = { scale: 1, x: 0, y: 0 };
    setZoom(zoomRef.current);
  }, [displayedUri, width, height]);

  const stepPanoramaZoom = (step: number) => {
    const scale = Math.max(1, Math.min(4, zoomRef.current.scale + step));
    zoomRef.current = { scale, x: 0, y: 0 };
    setZoom(zoomRef.current);
  };

  const photoGestures = useMemo(() => {
    let pinched = false;
    let pinchDistance = 0;
    let pinchScale = 1;
    let start = zoomRef.current;
    const update = (scale: number, x: number, y: number) => {
      const maxX = viewport.current.width * (scale - 1) / 2;
      const maxY = viewport.current.height * (scale - 1) / 2;
      zoomRef.current = {
        scale,
        x: Math.max(-maxX, Math.min(maxX, x)),
        y: Math.max(-maxY, Math.min(maxY, y)),
      };
      setZoom(zoomRef.current);
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: event => event.nativeEvent.touches.length >= 2,
      onMoveShouldSetPanResponder: (event, { dx, dy }) =>
        event.nativeEvent.touches.length >= 2 || zoomRef.current.scale > 1 ||
        (!showPanorama && photoCount > 1 && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy)),
      onPanResponderGrant: () => {
        pinched = false;
        pinchDistance = 0;
        start = zoomRef.current;
      },
      onPanResponderMove: (event, { dx, dy }) => {
        const [first, second] = event.nativeEvent.touches;
        if (first && second) {
          const distance = Math.hypot(first.pageX - second.pageX, first.pageY - second.pageY);
          if (!pinchDistance) {
            pinchDistance = distance;
            pinchScale = zoomRef.current.scale;
          }
          pinched = true;
          if (pinchDistance > 0) {
            const scale = Math.max(1, Math.min(4, pinchScale * distance / pinchDistance));
            update(scale, zoomRef.current.x, zoomRef.current.y);
          }
        } else if (pinched) {
          pinchDistance = 0;
        } else if (start.scale > 1) {
          update(start.scale, start.x + dx, start.y + dy);
        }
      },
      onPanResponderRelease: (_, { dx, dy }) => {
        if (pinched || start.scale > 1 || showPanorama || photoCount < 2 ||
            Math.abs(dx) < 40 || Math.abs(dx) <= Math.abs(dy)) return;
        const direction = dx < 0 ? 1 : -1;
        setSelectedIndex((index) => Math.max(0, Math.min(photoCount - 1, index + direction)));
      },
    });
  }, [photoCount, showPanorama]);

  const previewPanorama = useCallback(async () => {
    if (stitchInProgress.current) return;
    if (panoramaUri) {
      setShowPanorama(true);
      return;
    }
    stitchInProgress.current = true;
    setStitching(true);
    setMessage('Stitching shelf photos…');
    try {
      const result = await imageProcessing.stitchImages(
        capturedImages.map(({ imageUri }) => imageUri),
        SHELF_PANORAMA_MIN_OVERLAP_PERCENT
      );
      setPanoramaUri(result.combinedImagePath);
      setShowPanorama(true);
      setMessage(undefined);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to stitch these photos.');
    } finally {
      stitchInProgress.current = false;
      setStitching(false);
    }
  }, [capturedImages, panoramaUri]);

  useEffect(() => {
    if (!canPreviewPanorama || autoPreviewStarted.current) return;
    autoPreviewStarted.current = true;
    void previewPanorama();
  }, [canPreviewPanorama, previewPanorama]);

  const closeReview = () => {
    if (capturedImages.length > 0) goToStep('camera');
    else if (onClose) onClose();
  };

  const confirmUndo = () => {
    if (!undoLastCapture || stitching) return;
    setShowUndoDialog(true);
  };

  const deleteLastPhoto = () => {
    setShowUndoDialog(false);
    if (!undoLastCapture) return;
    undoLastCapture();
    setPanoramaUri(undefined);
    setShowPanorama(false);
    setMessage(undefined);
    if (capturedImages.length === 1) goToStep('camera');
    else setSelectedIndex((index) => Math.min(index, capturedImages.length - 2));
  };

  return (
    <View style={[styles.page, { paddingTop: insets.top, paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right }]}>
      <View style={[styles.content, landscape && styles.landscapeContent]}>
      <View style={[styles.viewer, landscape && styles.landscapeViewer]}>
        <View
          style={[styles.image, { overflow: 'hidden' }]}
          onLayout={({ nativeEvent: { layout } }) => { viewport.current = layout; }}
          {...photoGestures.panHandlers}
        >
        <Image
          pointerEvents="none"
          source={displayedUri ? { uri: displayedUri } : undefined}
          style={[styles.image, {
            transform: [{ translateX: zoom.x }, { translateY: zoom.y }, { scale: zoom.scale }],
          }]}
          resizeMode="contain"
        />
        </View>
        {showPanorama && (
          <View pointerEvents="none" style={styles.panoramaTitle}>
            <Text style={styles.counter}>Shelf panorama</Text>
          </View>
        )}
        {showPanorama && !!displayedUri && (
          <View style={styles.panoramaZoomControls}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Zoom out"
              disabled={zoom.scale <= 1}
              onPress={() => stepPanoramaZoom(-0.5)}
              style={styles.panoramaZoomButton}
            >
              <Text style={styles.panoramaZoomLabel}>−</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Zoom in"
              disabled={zoom.scale >= 4}
              onPress={() => stepPanoramaZoom(0.5)}
              style={styles.panoramaZoomButton}
            >
              <Text style={styles.panoramaZoomLabel}>+</Text>
            </Pressable>
          </View>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close gallery"
          onPress={closeReview}
          style={styles.closeButton}
        >
          <Text style={styles.close}>×</Text>
        </Pressable>
        {canPreviewPanorama && !showPanorama && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Preview panorama"
            accessibilityState={{ busy: stitching }}
            disabled={stitching}
            onPress={previewPanorama}
            style={[styles.closeButton, styles.panoramaShortcut, undoLastCapture && styles.panoramaBesideUndo]}
          >
            {stitching ? <ActivityIndicator color="#fff" /> : (
                <View style={styles.panoramaIcon}>
                  <View style={styles.panoramaPeak} />
                  <View style={styles.panoramaSun} />
                </View>
            )}
          </Pressable>
        )}
        {undoLastCapture && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Delete last captured photo"
            disabled={stitching}
            onPress={confirmUndo}
            style={[styles.closeButton, styles.undoButton, stitching && styles.disabledButton]}
          >
            <View pointerEvents="none" style={styles.undoIcon}>
              <View style={styles.undoCurve} />
              <View style={styles.undoArrowhead} />
            </View>
          </Pressable>
        )}
      </View>

      <View style={[
        styles.bottomPanel,
        landscape && styles.sidePanel,
      ]}>
        <ScrollView
          horizontal={!landscape}
          style={styles.thumbnailScroller}
          contentContainerStyle={landscape ? styles.thumbnailColumn : styles.thumbnailRow}
          showsHorizontalScrollIndicator={false}
        >
          {capturedImages.map((image, index) => (
            <Pressable
              key={`${image.imageUri}-${index}`}
              accessibilityLabel={`View captured image ${index + 1}`}
              accessibilityRole="button"
              accessibilityState={{ selected: !showPanorama && index === selectedIndex }}
              onPress={() => {
                setSelectedIndex(index);
                setShowPanorama(false);
              }}
              style={
                !showPanorama && index === selectedIndex
                  ? styles.selectedThumbnail
                  : styles.thumbnailFrame
              }
            >
              <Image
                source={{ uri: image.imageUri }}
                style={styles.thumbnail}
              />
              <Text style={styles.thumbnailNumber}>{index + 1}</Text>
            </Pressable>
          ))}
        </ScrollView>

      </View>
      </View>
      {message && (
        <View pointerEvents="none" style={[styles.snackbar, { bottom: insets.bottom + (landscape ? 16 : 86) }]}>
          <Text accessibilityLiveRegion="polite" style={styles.snackbarText}>{message}</Text>
        </View>
      )}
      <Modal
        transparent
        animationType="fade"
        supportedOrientations={['portrait', 'landscape']}
        visible={showUndoDialog}
        onRequestClose={() => setShowUndoDialog(false)}
      >
        <View style={styles.dialogBackdrop}>
          <View accessibilityViewIsModal style={styles.dialogCard}>
            <Text accessibilityRole="header" style={styles.dialogTitle}>Delete last photo?</Text>
            <Text style={styles.dialogBody}>
              This removes the most recently captured photo from this session.
            </Text>
            <View style={styles.dialogActions}>
              <Pressable
                accessibilityRole="button"
                style={styles.cancelButton}
                onPress={() => setShowUndoDialog(false)}
              >
                <Text style={styles.dialogButtonText}>Cancel</Text>
              </Pressable>
              <Pressable accessibilityRole="button" style={styles.deleteButton} onPress={deleteLastPhoto}>
                <Text style={styles.dialogButtonText}>Delete photo</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  dialogBackdrop: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
    backgroundColor: 'rgba(0,0,0,0.68)',
  },
  dialogCard: {
    width: '100%',
    maxWidth: 360,
    padding: 20,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#354957',
    backgroundColor: '#182531',
  },
  dialogTitle: { color: '#fff', fontSize: 20, fontWeight: '700' },
  dialogBody: { color: '#c5d3de', fontSize: 14, lineHeight: 20, marginTop: 8 },
  dialogActions: { flexDirection: 'row', gap: 10, marginTop: 20 },
  cancelButton: { flex: 1, minHeight: 44, padding: 8, borderRadius: 10, backgroundColor: '#2b3d4c', justifyContent: 'center' },
  deleteButton: { flex: 1, minHeight: 44, padding: 8, borderRadius: 10, backgroundColor: '#b83242', justifyContent: 'center' },
  dialogButtonText: { color: '#fff', fontWeight: '700', textAlign: 'center' },
  panoramaShortcut: { left: undefined, right: 8 },
  panoramaBesideUndo: { right: 60 },
  panoramaIcon: {
    width: 24,
    height: 14,
    borderWidth: 1.5,
    borderColor: '#fff',
    borderRadius: 3,
    overflow: 'hidden',
  },
  panoramaPeak: {
    position: 'absolute',
    left: 3,
    top: 6,
    width: 12,
    height: 12,
    borderTopWidth: 1.5,
    borderLeftWidth: 1.5,
    borderColor: '#fff',
    transform: [{ rotate: '45deg' }],
  },
  panoramaSun: {
    position: 'absolute',
    top: 2,
    right: 3,
    width: 3,
    height: 3,
    borderRadius: 2,
    backgroundColor: '#fff',
  },
  page: { flex: 1, backgroundColor: '#101820' },
  panoramaTitle: {
    position: 'absolute',
    top: 12,
    alignSelf: 'center',
    borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.72)',
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  closeButton: {
    position: 'absolute', top: 8, left: 8,
    width: 44, height: 44, borderRadius: 22, backgroundColor: '#243442',
    alignItems: 'center', justifyContent: 'center',
  },
  close: { color: '#fff', fontSize: 30, lineHeight: 34, includeFontPadding: false },
  undoButton: { left: undefined, right: 8 },
  undoIcon: { width: 24, height: 24 },
  undoCurve: {
    position: 'absolute',
    top: 8,
    left: 5,
    width: 16,
    height: 11,
    borderColor: '#fff',
    borderWidth: 2,
    borderLeftWidth: 0,
    borderTopRightRadius: 6,
    borderBottomRightRadius: 6,
  },
  undoArrowhead: {
    position: 'absolute',
    top: 5,
    left: 5,
    width: 8,
    height: 8,
    borderLeftWidth: 2,
    borderBottomWidth: 2,
    borderColor: '#fff',
    transform: [{ rotate: '45deg' }],
  },
  disabledButton: { opacity: 0.5 },
  counter: { color: '#fff', fontSize: 16, fontWeight: '700' },
  content: { flex: 1 },
  landscapeContent: { flexDirection: 'row', paddingHorizontal: 8, paddingBottom: 8, gap: 4 },
  landscapeViewer: { marginHorizontal: 0 },
  sidePanel: {
    width: 66, paddingHorizontal: 4, marginTop: 0, borderRadius: 12, flexDirection: 'column',
    alignItems: 'stretch',
  },
  thumbnailColumn: { alignItems: 'center', gap: 3 },
  viewer: {
    flex: 1,
    backgroundColor: '#000',
    marginHorizontal: 8,
    borderRadius: 12,
    overflow: 'hidden',
  },
  panoramaZoomControls: { position: 'absolute', right: 12, bottom: 12, flexDirection: 'row', gap: 8 },
  panoramaZoomButton: {
    width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(0,0,0,0.8)',
    alignItems: 'center', justifyContent: 'center',
  },
  panoramaZoomLabel: { color: '#fff', fontSize: 24 },
  image: { width: '100%', height: '100%' },
  bottomPanel: {
    minHeight: 76,
    marginTop: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    backgroundColor: '#182531',
    flexDirection: 'row',
    alignItems: 'center',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
  },
  snackbar: {
    position: 'absolute',
    alignSelf: 'center',
    maxWidth: '80%',
    zIndex: 10,
    backgroundColor: '#243442',
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  snackbarText: {
    color: '#fff',
    textAlign: 'center',
  },
  thumbnailRow: { alignItems: 'center', gap: 8, paddingRight: 10 },
  thumbnailScroller: { flex: 1 },
  selectedThumbnail: {
    borderWidth: 3,
    borderColor: '#20a9d6',
    borderRadius: 7,
    padding: 2,
    backgroundColor: '#fff',
  },
  thumbnailFrame: {
    borderWidth: 2,
    borderColor: 'transparent',
    borderRadius: 7,
    padding: 3,
  },
  thumbnail: {
    width: 48,
    height: 48,
    borderRadius: 4,
    backgroundColor: '#ddd',
  },
  thumbnailNumber: {
    position: 'absolute', right: 4, bottom: 4, color: '#fff', backgroundColor: '#101820',
    paddingHorizontal: 4, borderRadius: 4, fontSize: 10, fontWeight: '700',
  },
});
