import { useMemo, useState } from 'react';
import { Image, PanResponder, StyleSheet, Text, View } from 'react-native';
import { ActionButton } from '../components/ui';
import { useAudit } from '../context/AuditContext';
import { imageProcessing } from '../native/ImageProcessing';

export function CropScreen() {
  const { imageUri: uri, setCrop, replaceImage, goToStep } = useAudit();
  const [rect, setRect] = useState({ x: 12, y: 12, width: 90, height: 90 });
  const [zoom, setZoom] = useState(1);
  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderMove: (_, gesture) =>
          setRect((current) => ({
            ...current,
            x: Math.max(
              0,
              Math.min(100 - current.width, current.x + gesture.dx / 4)
            ),
            y: Math.max(
              0,
              Math.min(100 - current.height, current.y + gesture.dy / 5)
            ),
          })),
      }),
    []
  );

  const done = async () => {
    if (!uri) {
      return;
    }
    const crop = {
      x: rect.x / 100,
      y: rect.y / 100,
      width: rect.width / 100,
      height: rect.height / 100,
    };
    setCrop(crop);
    const processed = await imageProcessing.crop(uri, crop);
    replaceImage(processed);
    goToStep('blur');
  };

  return (
    <View style={styles.page}>
      <Text style={styles.title}>Crop & Review</Text>
      <View style={styles.canvas}>
        <Image
          source={uri ? { uri } : undefined}
          style={[styles.image, { transform: [{ scale: zoom }] }]}
          resizeMode="cover"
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
            <View style={styles.gridV} />
            <View style={styles.gridH} />
          </View>
        </View>
      </View>
      <View style={styles.zoomRow}>
        <ActionButton
          label="−"
          onPress={() => setZoom((v) => Math.max(1, v - 0.15))}
          variant="secondary"
        />
        <Text style={styles.zoomText}>{zoom.toFixed(1)}×</Text>
        <ActionButton
          label="+"
          onPress={() => setZoom((v) => Math.min(3, v + 0.15))}
          variant="secondary"
        />
      </View>
      <View style={styles.actions}>
        <ActionButton
          label="Reset"
          onPress={() => {
            setRect({ x: 12, y: 12, width: 90, height: 90 });
            setZoom(1);
          }}
          variant="secondary"
        />
        <ActionButton
          label="Retake"
          onPress={() => goToStep('camera')}
          variant="secondary"
        />
        <ActionButton label="Done" onPress={done} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#000', paddingTop: 66 },
  title: { color: '#fff', fontSize: 21, textAlign: 'center', marginBottom: 22 },
  canvas: { height: '62%', overflow: 'hidden', backgroundColor: '#171717' },
  image: { height: '100%', width: '100%' },
  crop: { position: 'absolute', borderWidth: 2, borderColor: '#fff' },
  grid: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'center',
    alignItems: 'center',
  },
  gridV: { height: '100%', width: 1, backgroundColor: 'rgba(255,255,255,.7)' },
  gridH: {
    width: '100%',
    height: 1,
    position: 'absolute',
    backgroundColor: 'rgba(255,255,255,.7)',
  },
  zoomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    marginTop: 22,
  },
  zoomText: {
    color: '#fff',
    fontWeight: '800',
    minWidth: 45,
    textAlign: 'center',
  },
  actions: { flexDirection: 'row', gap: 10, padding: 20, marginTop: 'auto' },
});
