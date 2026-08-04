import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, StyleSheet, Text, View } from 'react-native';
import { ActionButton } from '../components/ui';
import { imageProcessing } from '../native/ImageProcessing';
import { useAudit } from '../context/AuditContext';

export function BlurScreen() {
  const { imageUri: uri, setBlur, goToStep } = useAudit();
  const [loading, setLoading] = useState(true);
  const [blurry, setBlurry] = useState(false);

  useEffect(() => {
    let live = true;
    if (!uri) {
      goToStep('camera');
      return;
    }
    imageProcessing
      .analyzeBlur(uri)
      .then((result) => {
        if (live) {
          setBlur(result);
          setBlurry(result.isBlurry);
        }
      })
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [goToStep, setBlur, uri]);

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#a65aff" />
        <Text style={styles.loading}>Checking image sharpness…</Text>
      </View>
    );
  }

  return (
    <View style={styles.page}>
      <Image source={{ uri }} style={styles.image} resizeMode="contain" />
      {blurry ? (
        <View style={styles.warning}>
          <Text style={styles.warningTitle}>Captured photo may be blurred</Text>
          <Text style={styles.warningText}>
            The sharpness check detected insufficient detail. Retake for the
            best audit quality.
          </Text>
          <ActionButton
            label="Retake"
            onPress={() => goToStep('camera')}
          />
          <ActionButton
            label="Continue anyway"
            onPress={() => goToStep('review')}
            variant="secondary"
          />
        </View>
      ) : (
        <View style={styles.warning}>
          <Text style={styles.ok}>Sharpness check passed</Text>
          <ActionButton
            label="Continue to review"
            onPress={() => goToStep('review')}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#000' },
  center: {
    flex: 1,
    backgroundColor: '#000',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 15,
  },
  loading: { color: '#fff' },
  image: { flex: 1 },
  warning: { backgroundColor: '#241132', padding: 22, gap: 14 },
  warningTitle: { fontSize: 21, color: '#ff747c', fontWeight: '900' },
  warningText: { color: '#e5dcec', lineHeight: 21 },
  ok: { fontSize: 20, color: '#51db93', fontWeight: '800' },
});
