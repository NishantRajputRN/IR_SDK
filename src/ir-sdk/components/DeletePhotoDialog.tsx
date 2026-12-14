import { Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';

export function DeletePhotoDialog({ visible, photoUri, onCancel, onDelete, onShareLogs }: {
  visible: boolean;
  photoUri?: string;
  onCancel: () => void;
  onDelete: () => void;
  onShareLogs?: () => void;
}) {
  return (
    <Modal transparent animationType="fade" visible={visible}
      supportedOrientations={['portrait', 'landscape']} onRequestClose={onCancel}>
      <View style={styles.backdrop}>
        <View accessibilityViewIsModal style={styles.card}>
          <View style={styles.details}>
            {photoUri && <Image source={{ uri: photoUri }} style={styles.thumbnail} />}
            <View style={styles.copy}>
              <Text accessibilityRole="header" style={styles.title}>Delete last photo?</Text>
              <Text style={styles.body}>This photo will be removed from the current session.</Text>
            </View>
          </View>
          <View style={styles.actions}>
            <Pressable accessibilityRole="button" style={styles.button} onPress={onCancel}>
              <Text style={styles.buttonText}>Keep photo</Text>
            </Pressable>
            <Pressable accessibilityRole="button" style={[styles.button, styles.delete]} onPress={onDelete}>
              <Text style={styles.buttonText}>Delete photo</Text>
            </Pressable>
          </View>
          {onShareLogs && (
            <Pressable accessibilityRole="button" style={[styles.button, styles.shareLogs]} onPress={onShareLogs}>
              <Text style={styles.buttonText}>Share camera logs</Text>
            </Pressable>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1, justifyContent: 'center', alignItems: 'center',
    padding: 20, backgroundColor: 'rgba(0,0,0,0.72)',
  },
  card: {
    width: '100%', maxWidth: 400, borderRadius: 22, padding: 20,
    backgroundColor: '#182531', borderWidth: 1, borderColor: '#354957',
  },
  details: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  thumbnail: { width: 56, height: 64, borderRadius: 10, backgroundColor: '#263847' },
  copy: { flex: 1 },
  title: { color: '#fff', fontSize: 20, fontWeight: '700' },
  body: { color: '#c5d3de', fontSize: 14, lineHeight: 20, marginTop: 5 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 20 },
  button: {
    flex: 1, minHeight: 48, borderRadius: 12, padding: 10,
    justifyContent: 'center', backgroundColor: '#2b3d4c',
  },
  delete: { backgroundColor: '#b83242' },
  shareLogs: { flex: 0, marginTop: 10 },
  buttonText: { color: '#fff', fontWeight: '700', textAlign: 'center' },
});
