import { useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { ActionButton } from '../components/ui';
import { useAudit } from '../context/AuditContext';
import { uploadQueue } from '../services/uploadQueue';

export function ReviewScreen() {
  const {
    imageUri,
    crop,
    blur,
    metadata,
    orientation,
    uploadStatus,
    uploadProgress,
    uploadUrl,
    setUpload,
    resetAudit,
    goToStep,
    onComplete,
    onFinish,
  } = useAudit();
  const [message, setMessage] = useState<string>();
  const [finishing, setFinishing] = useState(false);

  const upload = async () => {
    if (!imageUri) {
      return;
    }
    const job = await uploadQueue.enqueue({
      uri: imageUri,
      metadata,
      crop,
    });
    setUpload({ status: 'uploading', progress: 0 });
    try {
      await uploadQueue.upload(job, uploadUrl, (progress) =>
        setUpload({ status: 'uploading', progress })
      );
      setUpload({ status: 'uploaded', progress: 1 });
      setMessage('Upload complete.');
    } catch {
      setUpload({
        status: 'queued',
        progress: 0,
        error: 'Offline or server unavailable',
      });
      setMessage(
        'Saved to offline queue. It will retry when connectivity returns.'
      );
    }
  };

  const completeCurrentImage = () => {
    if (imageUri && onComplete) {
      onComplete({
        imageUri,
        orientation,
        crop,
        blur,
        metadata,
      });
    }
  };

  const captureAnother = () => {
    completeCurrentImage();
    resetAudit();
    goToStep('orientation');
  };

  const finish = async () => {
    completeCurrentImage();
    if (onFinish) {
      try {
        setFinishing(true);
        setMessage('Uploading session images…');
        await onFinish();
      } catch (uploadError) {
        setMessage(
          uploadError instanceof Error
            ? uploadError.message
            : 'Unable to upload session images. Please retry.'
        );
        setFinishing(false);
      }
      return;
    }
    resetAudit();
    goToStep('orientation');
  };

  return (
    <View style={styles.page}>
      <Text style={styles.title}>Review shelf photo</Text>
      <Image
        source={imageUri ? { uri: imageUri } : undefined}
        style={styles.image}
        resizeMode="contain"
      />
      <View style={styles.info}>
        <Text style={styles.store}>{metadata.storeName}</Text>
        <Text style={styles.detail}>{metadata.shelfType}</Text>
        <Text style={styles.detail}>
          Image {metadata.imageCounter} · {orientation}
        </Text>
        {blur && (
          <Text style={styles.detail}>
            Laplacian variance: {blur.variance.toFixed(0)}
          </Text>
        )}
        {uploadStatus === 'uploading' && (
          <View style={styles.track}>
            <View
              style={[styles.progress, { width: `${uploadProgress * 100}%` }]}
            />
          </View>
        )}
        {message && <Text style={styles.message}>{message}</Text>}
        {uploadStatus !== 'uploaded' && (
          <ActionButton label="Upload photo" onPress={upload} />
        )}
        <ActionButton
          label="Capture another"
          onPress={captureAnother}
          disabled={finishing}
          variant={uploadStatus === 'uploaded' ? 'primary' : 'secondary'}
        />
        <ActionButton
          label={finishing ? 'Uploading images…' : 'Finish session'}
          onPress={finish}
          disabled={finishing}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#101015', paddingTop: 60 },
  title: {
    color: '#fff',
    textAlign: 'center',
    fontSize: 22,
    fontWeight: '900',
    marginBottom: 14,
  },
  image: { height: '48%', width: '100%' },
  info: { padding: 24, gap: 8 },
  store: { color: '#fff', fontSize: 18, fontWeight: '800' },
  detail: { color: '#bbb8c3' },
  track: {
    height: 8,
    borderRadius: 4,
    backgroundColor: '#393642',
    overflow: 'hidden',
    marginVertical: 5,
  },
  progress: { height: '100%', backgroundColor: '#31cf81' },
  message: { color: '#74e8af' },
});
