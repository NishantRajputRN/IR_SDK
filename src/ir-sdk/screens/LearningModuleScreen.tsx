import { sdkFetch } from '../services/sdkFetch';
import React, { useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useSafeAreaInsets } from 'react-native-safe-area-context';

type Detection = { id?: number; bbox: number[] };
type LearningImage = {
  image_name: string;
  bucket?: string;
  image_url?: string;
  image_width: number;
  image_height: number;
  boxes?: Detection[];
  status?: string;
};

const LEARNING_API_BASE_URL = 'http://shelfassure.api.parinaam.in';

export async function downloadLearningResults(signal?: AbortSignal): Promise<LearningImage[]> {
  const response = await sdkFetch(`${LEARNING_API_BASE_URL}/result/v1/getDeduplicateJson`, {
    method: 'POST',
    signal,
  });
  if (!response.ok) throw new Error(`Learning results request failed (${response.status})`);
  const body = await response.json();
  if (body?.success !== true || !Array.isArray(body.data?.results)) return [];
  return body.data.results.filter((item: LearningImage | null) =>
    item && item.status === 'success' && typeof item.image_name === 'string' &&
    Number.isFinite(item.image_width) && item.image_width > 0 &&
    Number.isFinite(item.image_height) && item.image_height > 0 &&
    (item.image_url || (typeof item.bucket === 'string' && /^[a-z0-9-]+$/.test(item.bucket)))
  );
}

function ShelfImage({ item }: { item: LearningImage }) {
  const [imageState, setImageState] = useState<'loading' | 'loaded' | 'failed'>('loading');
  const uri = item.image_url ??
    `https://shelfassure.parinaam.in/api/uploads/files/${encodeURIComponent(item.bucket || 'cpmindia')}/${item.image_name.split('/').map(encodeURIComponent).join('/')}`;
  const boxes = Array.isArray(item.boxes) ? item.boxes : [];
  const { image_width: width, image_height: height } = item;
  return (
    <View style={{ width: '100%', aspectRatio: width / height, backgroundColor: '#182531' }}>
      <Image source={{ uri }} resizeMode="stretch" style={StyleSheet.absoluteFill}
        onLoad={() => setImageState('loaded')} onError={() => setImageState('failed')} />
      {imageState === 'failed' ? <Text style={styles.text}>Could not load shelf image.</Text> : imageState === 'loaded' && boxes.map((box, index) => {
        if (!Array.isArray(box?.bbox) || box.bbox.length !== 4 || !box.bbox.every(Number.isFinite)) return null;
        const [x1, y1, x2, y2] = box.bbox;
        const left = Math.max(0, x1);
        const top = Math.max(0, y1);
        const right = Math.min(width, x2);
        const bottom = Math.min(height, y2);
        if (right <= left || bottom <= top) return null;
        return <View key={index} pointerEvents="none" style={{
          position: 'absolute',
          left: `${left / width * 100}%`,
          top: `${top / height * 100}%`,
          width: `${(right - left) / width * 100}%`,
          height: `${(bottom - top) / height * 100}%`,
          borderWidth: 1.5,
          borderColor: '#59f4b0',
        }} />;
      })}
    </View>
  );
}

export function LearningModuleScreen({ route, navigation }: {
  route: { params?: { images?: LearningImage[] } };
  navigation: { goBack(): void };
}) {
  const insets = useSafeAreaInsets();
  const images = route.params?.images ?? [];
  return (
    <View style={[styles.page, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" onPress={() => navigation.goBack()}>
          <Text style={styles.text}>Back</Text>
        </Pressable>
        <Text accessibilityRole="header" style={styles.title}>Learning module</Text>
      </View>
      <ScrollView contentContainerStyle={styles.images}>
        {images.length === 0 && <Text style={styles.text}>No shelf results available.</Text>}
        {images.map((item, index) => <ShelfImage key={`${item.image_name}-${index}`} item={item} />)}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#101820' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 20, padding: 16 },
  title: { color: '#fff', fontSize: 20, fontWeight: '700' },
  text: { color: '#fff', fontSize: 16 },
  images: { padding: 12, gap: 16 },
});
