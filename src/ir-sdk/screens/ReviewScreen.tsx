import { useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useAudit } from '../context/AuditContext';

export function ReviewScreen() {
  const { capturedImages, goToStep, onFinish, onClose } = useAudit();
  const [selectedIndex, setSelectedIndex] = useState(
    Math.max(0, capturedImages.length - 1)
  );
  const [message, setMessage] = useState<string>();
  const [finishing, setFinishing] = useState(false);

  const closeReview = () => {
    if (capturedImages.length > 0) goToStep('camera');
    else if (onClose) onClose();
  };

  const finish = async () => {
    if (!onFinish) {
      goToStep('camera');
      return;
    }
    try {
      setFinishing(true);
      setMessage('Uploading images…');
      await onFinish();
    } catch (uploadError) {
      setMessage(
        uploadError instanceof Error
          ? uploadError.message
          : 'Unable to upload images. Please retry.'
      );
      setFinishing(false);
    }
  };

  return (
    <View style={styles.page}>
      <View style={styles.topBar}>
        <Pressable accessibilityLabel="Close review" onPress={closeReview}>
          <Text style={styles.close}>×</Text>
        </Pressable>
        <Text style={styles.counter}>
          {capturedImages.length > 0
            ? `Image ${selectedIndex + 1} of ${capturedImages.length}`
            : 'Captured images'}
        </Text>
        <View style={styles.topSpacer} />
      </View>

      <View style={styles.viewer}>
        <Image
          source={
            capturedImages[selectedIndex]?.imageUri
              ? { uri: capturedImages[selectedIndex].imageUri }
              : undefined
          }
          style={styles.image}
          resizeMode="contain"
        />
      </View>

      <View style={styles.bottomPanel}>
        {message && <Text style={styles.message}>{message}</Text>}
        <ScrollView
          horizontal
          style={styles.thumbnailScroller}
          contentContainerStyle={styles.thumbnailRow}
          showsHorizontalScrollIndicator={false}
        >
          {capturedImages.map((image, index) => (
            <Pressable
              key={`${image.imageUri}-${index}`}
              accessibilityLabel={`View captured image ${index + 1}`}
              onPress={() => setSelectedIndex(index)}
              style={
                index === selectedIndex
                  ? styles.selectedThumbnail
                  : styles.thumbnailFrame
              }
            >
              <Image
                source={{ uri: image.imageUri }}
                style={styles.thumbnail}
              />
            </Pressable>
          ))}
        </ScrollView>

        <View style={styles.actions}>
          <Pressable
            accessibilityLabel="Upload session images"
            disabled={finishing}
            onPress={finish}
            style={[styles.uploadButton, finishing && styles.disabled]}
          >
            {finishing ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <View style={styles.uploadIconCircle}>
                <Text style={styles.uploadIcon}>↑</Text>
              </View>
            )}
            <Text style={styles.uploadLabel}>
              {finishing ? 'Uploading' : 'Upload'}
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#080808', paddingTop: 20 },
  topBar: {
    height: 68,
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  close: { color: '#fff', fontSize: 48, fontWeight: '200', lineHeight: 50 },
  counter: { color: '#fff', fontSize: 16, fontWeight: '700' },
  topSpacer: { width: 42 },
  viewer: {
    flex: 1,
    backgroundColor: '#000',
    marginHorizontal: 8,
    borderRadius: 12,
    overflow: 'hidden',
  },
  image: { width: '100%', height: '100%' },
  bottomPanel: {
    height: 96,
    marginTop: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    backgroundColor: '#f7f7f7',
    flexDirection: 'row',
    alignItems: 'center',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
  },
  message: {
    position: 'absolute',
    left: 16,
    right: 16,
    top: -38,
    color: '#fff',
    backgroundColor: 'rgba(0,0,0,.72)',
    borderRadius: 10,
    padding: 10,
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
    width: 44,
    height: 58,
    borderRadius: 4,
    backgroundColor: '#ddd',
  },
  actions: {
    marginLeft: 'auto',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  uploadButton: {
    minWidth: 92,
    height: 46,
    borderRadius: 23,
    paddingHorizontal: 8,
    backgroundColor: '#168fbe',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    shadowColor: '#0878a9',
    shadowOpacity: 0.28,
    shadowRadius: 7,
    shadowOffset: { width: 0, height: 4 },
    elevation: 5,
  },
  uploadIconCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,.72)',
    backgroundColor: 'rgba(255,255,255,.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  uploadIcon: {
    color: '#fff',
    fontSize: 20,
    fontWeight: '500',
    lineHeight: 22,
  },
  uploadLabel: { color: '#fff', fontSize: 13, fontWeight: '700' },
  disabled: { opacity: 0.45 },
});
