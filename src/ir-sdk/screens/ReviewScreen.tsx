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
  const {
    imageUri,
    crop,
    blur,
    metadata,
    orientation,
    resetAudit,
    goToStep,
    onComplete,
    onFinish,
    onClose,
  } = useAudit();
  const [message, setMessage] = useState<string>();
  const [finishing, setFinishing] = useState(false);

  const completeCurrentImage = () => {
    if (imageUri && onComplete) {
      onComplete({ imageUri, orientation, crop, blur, metadata });
    }
  };

  const captureAnother = () => {
    completeCurrentImage();
    resetAudit();
    goToStep('camera');
  };

  const retake = () => goToStep('camera');
  const closeReview = () => {
    if (onClose) onClose();
    else retake();
  };

  const finish = async () => {
    completeCurrentImage();
    if (!onFinish) {
      resetAudit();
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
        <Text style={styles.counter}>Image {metadata.imageCounter}</Text>
        <View style={styles.topSpacer} />
      </View>

      <View style={styles.viewer}>
        <Image
          source={imageUri ? { uri: imageUri } : undefined}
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
          {imageUri && (
            <View style={styles.selectedThumbnail}>
              <Image source={{ uri: imageUri }} style={styles.thumbnail} />
            </View>
          )}
          <Pressable
            accessibilityLabel="Retake photo"
            disabled={finishing}
            onPress={retake}
            style={styles.smallAction}
          >
            <Text style={styles.smallActionIcon}>↶</Text>
            <Text style={styles.smallActionLabel}>Retake</Text>
          </Pressable>
        </ScrollView>

        <View style={styles.actions}>
          <Pressable
            accessibilityLabel="Capture another image"
            disabled={finishing}
            onPress={captureAnother}
            style={[styles.addButton, finishing && styles.disabled]}
          >
            <Text style={styles.addIcon}>+</Text>
            <Text style={styles.addLabel}>Add</Text>
          </Pressable>
          <Pressable
            accessibilityLabel="Upload session images"
            disabled={finishing}
            onPress={finish}
            style={[styles.uploadButton, finishing && styles.disabled]}
          >
            {finishing ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.uploadIcon}>↑</Text>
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
    height: 130,
    marginTop: 8,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 14,
    backgroundColor: '#f7f7f7',
    flexDirection: 'row',
    alignItems: 'center',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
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
  thumbnailRow: { alignItems: 'center', gap: 12, paddingRight: 12 },
  thumbnailScroller: { flex: 1 },
  selectedThumbnail: {
    borderWidth: 3,
    borderColor: '#ff6b00',
    borderRadius: 9,
    padding: 3,
    backgroundColor: '#fff',
  },
  thumbnail: { width: 54, height: 72, borderRadius: 5, backgroundColor: '#ddd' },
  smallAction: {
    width: 58,
    height: 72,
    borderRadius: 14,
    backgroundColor: '#e9e9e9',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
  },
  smallActionIcon: { color: '#171717', fontSize: 27, lineHeight: 29 },
  smallActionLabel: { color: '#333', fontSize: 11, fontWeight: '600' },
  actions: {
    marginLeft: 'auto',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  addButton: {
    width: 66,
    height: 66,
    borderRadius: 33,
    backgroundColor: '#202124',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addIcon: { color: '#fff', fontSize: 35, fontWeight: '200', lineHeight: 31 },
  addLabel: { color: '#fff', fontSize: 10, fontWeight: '700' },
  uploadButton: {
    width: 74,
    height: 74,
    borderRadius: 37,
    backgroundColor: '#ff6b00',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#ff6b00',
    shadowOpacity: 0.28,
    shadowRadius: 7,
    elevation: 5,
  },
  uploadIcon: {
    color: '#fff',
    fontSize: 36,
    fontWeight: '300',
    lineHeight: 34,
  },
  uploadLabel: { color: '#fff', fontSize: 11, fontWeight: '800' },
  disabled: { opacity: 0.45 },
});
