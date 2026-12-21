import { DeletePhotoDialog } from '../components/DeletePhotoDialog';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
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
  const stackGroups = useMemo(() => {
    const groups = new Map<number, Array<{ image: typeof capturedImages[number]; index: number }>>();
    capturedImages.forEach((image, index) => {
      const stackId = Math.max(1, Number(image.captureMetadata?.position?.[3]) || 1);
      const images = groups.get(stackId) ?? [];
      images.push({ image, index });
      groups.set(stackId, images);
    });
    return [...groups.entries()].map(([stackId, images]) => ({ stackId, images }));
  }, [capturedImages]);
  const [selectedStackId, setSelectedStackId] = useState(() =>
    Math.max(1, Number(capturedImages[capturedImages.length - 1]?.captureMetadata?.position?.[3]) || 1)
  );
  const selectedStack = stackGroups.find(group => group.stackId === selectedStackId) ?? stackGroups[stackGroups.length - 1];
  const selectedStackPosition = Math.max(0, stackGroups.findIndex(group => group.stackId === selectedStack?.stackId));
  const selectedStackImages = selectedStack?.images ?? [];
  const [selectedIndex, setSelectedIndex] = useState(Math.max(0, capturedImages.length - 1));
  const [message, setMessage] = useState<string>();
  const [stitching, setStitching] = useState(false);
  useEffect(() => {
    if (!message || stitching) return;
    const timeout = setTimeout(() => setMessage(undefined), 5000);
    return () => clearTimeout(timeout);
  }, [message, stitching]);
  const [panoramaUris, setPanoramaUris] = useState<Record<number, string>>({});
  const [showPanorama, setShowPanorama] = useState(false);
  const [showUndoDialog, setShowUndoDialog] = useState(false);
  const selectStackAt = (position: number) => {
    const group = stackGroups[position];
    if (!group || stitching) return;
    setSelectedStackId(group.stackId);
    setSelectedIndex(group.images[0]?.index ?? 0);
    setShowPanorama(false);
  };
  const stitchInProgress = useRef(false);
  const selectedStackIdRef = useRef(selectedStack?.stackId);
  selectedStackIdRef.current = selectedStack?.stackId;
  const autoPreviewStarted = useRef(new Set<number>());
  const selectedPanoramaUri = selectedStack ? panoramaUris[selectedStack.stackId] : undefined;
  const canPreviewPanorama = Platform.OS === 'android' &&
    metadata.shelfType === 'shelf' && selectedStackImages.length > 1;
  const selectedImage = capturedImages[selectedIndex];
  const displayedUri = showPanorama ? selectedPanoramaUri : selectedImage?.imageUri;
  const photoCount = selectedStackImages.length;

  useEffect(() => {
    if (!selectedStack) return;
    if (selectedStack.stackId !== selectedStackId) {
      setSelectedStackId(selectedStack.stackId);
      setSelectedIndex(selectedStackImages[0]?.index ?? 0);
      setShowPanorama(false);
      return;
    }
    if (!selectedStackImages.some(item => item.index === selectedIndex)) {
      setSelectedIndex(selectedStackImages[0]?.index ?? 0);
      setShowPanorama(false);
    }
  }, [selectedStack, selectedStackId, selectedStackImages, selectedIndex]);
  useEffect(() => {
    setPanoramaUris({});
    setShowPanorama(false);
  }, [capturedImages]);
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
        const currentPosition = selectedStackImages.findIndex(item => item.index === selectedIndex);
        const nextPosition = Math.max(0, Math.min(photoCount - 1, currentPosition + direction));
        setSelectedIndex(selectedStackImages[nextPosition]?.index ?? selectedIndex);
      },
    });
  }, [photoCount, selectedStackImages, selectedIndex, showPanorama]);

  const previewPanorama = useCallback(async () => {
    if (stitchInProgress.current || !selectedStack || selectedStackImages.length < 2) return;
    const cachedPanorama = panoramaUris[selectedStack.stackId];
    if (cachedPanorama) {
      setShowPanorama(true);
      return;
    }
    stitchInProgress.current = true;
    setStitching(true);
    setMessage(`Stitching Partial Capture - ${selectedStack.stackId}…`);
    try {
      const result = await imageProcessing.stitchImages(
        selectedStackImages.map(({ image }) => image.imageUri),
        SHELF_PANORAMA_MIN_OVERLAP_PERCENT,
        selectedStackImages[0]?.image.orientation
      );
      setPanoramaUris(current => ({ ...current, [selectedStack.stackId]: result.combinedImagePath }));
      if (selectedStackIdRef.current === selectedStack.stackId) {
        setShowPanorama(true);
        setMessage(undefined);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to stitch these photos.');
    } finally {
      stitchInProgress.current = false;
      setStitching(false);
    }
  }, [panoramaUris, selectedStack, selectedStackImages]);

  useEffect(() => {
    if (!canPreviewPanorama || !selectedStack || autoPreviewStarted.current.has(selectedStack.stackId)) return;
    autoPreviewStarted.current.add(selectedStack.stackId);
    void previewPanorama();
  }, [canPreviewPanorama, previewPanorama, selectedStack]);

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
    setPanoramaUris({});
    setShowPanorama(false);
    setMessage(undefined);
    if (capturedImages.length === 1) goToStep('camera');
    else {
      const nextImage = capturedImages[capturedImages.length - 2];
      const nextStackId = Math.max(1, Number(nextImage?.captureMetadata?.position?.[3]) || 1);
      setSelectedStackId(nextStackId);
      setSelectedIndex(capturedImages.length - 2);
    }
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
            <Text style={styles.counter}>Partial Capture - {selectedStack?.stackId} panorama</Text>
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
        !landscape && stackGroups.length > 0 && styles.bottomPanelWithStacks,
        landscape && styles.sidePanel,
        landscape && stackGroups.length > 1 && styles.sidePanelWithStacks,
      ]}>
        {stackGroups.length > 0 && (
          <View style={styles.stackPager}>
            <Pressable accessibilityRole="button" accessibilityLabel="Previous Partial Capture stack"
              disabled={stitching || selectedStackPosition <= 0}
              onPress={() => selectStackAt(selectedStackPosition - 1)}
              style={[styles.stackPagerArrow, (stitching || selectedStackPosition <= 0) && styles.stackPagerArrowDisabled]}>
              <Text style={styles.stackPagerArrowText}>‹</Text>
            </Pressable>
            <Text accessibilityLiveRegion="polite" style={styles.stackPagerCount}>
              {selectedStackPosition + 1} / {stackGroups.length}
            </Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Next Partial Capture stack"
              disabled={stitching || selectedStackPosition >= stackGroups.length - 1}
              onPress={() => selectStackAt(selectedStackPosition + 1)}
              style={[styles.stackPagerArrow, (stitching || selectedStackPosition >= stackGroups.length - 1) && styles.stackPagerArrowDisabled]}>
              <Text style={styles.stackPagerArrowText}>›</Text>
            </Pressable>
          </View>
        )}
        <ScrollView
          horizontal={!landscape}
          style={styles.thumbnailScroller}
          contentContainerStyle={landscape ? styles.thumbnailColumn : styles.thumbnailRow}
          showsHorizontalScrollIndicator={false}
        >
          {selectedStackImages.map(({ image, index }, stackImageIndex) => (
            <Pressable
              key={`${image.imageUri}-${index}`}
              accessibilityLabel={`View Partial Capture ${selectedStack?.stackId}, image ${stackImageIndex + 1}`}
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
              <Text style={styles.thumbnailNumber}>{stackImageIndex + 1}</Text>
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
      <DeletePhotoDialog
        visible={showUndoDialog}
        photoUri={capturedImages[capturedImages.length - 1]?.imageUri}
        onCancel={() => setShowUndoDialog(false)}
        onDelete={deleteLastPhoto}
      />
    </View>
  );
}

const styles = StyleSheet.create({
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
  sidePanelWithStacks: { width: 90 },
  bottomPanelWithStacks: { minHeight: 124, flexDirection: 'column', alignItems: 'stretch' },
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
  stackPager: { height: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 0, marginBottom: 8 },
  stackPagerArrow: { width: 26, height: 34, marginHorizontal: -4, alignItems: 'center', justifyContent: 'center' },
  stackPagerArrowDisabled: { opacity: 0.4 },
  stackPagerArrowText: { color: '#fff', fontSize: 27, lineHeight: 30, fontWeight: '600' },
  stackPagerCount: { minWidth: 34, color: '#fff', fontSize: 15, fontWeight: '800', textAlign: 'center' },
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
