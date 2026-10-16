import { useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  Camera,
  useCameraDevice,
  useCameraPermission,
  useCodeScanner,
} from 'react-native-vision-camera';

export function BarcodeScannerScreen({
  onScanned,
  onClose,
}: {
  onScanned: (gtin: string) => void;
  onClose: () => void;
}) {
  const device = useCameraDevice('back');
  const { hasPermission, requestPermission } = useCameraPermission();
  const handled = useRef(false);
  const codeScanner = useCodeScanner({
    codeTypes: [
      'ean-13',
      'ean-8',
      'upc-a',
      'upc-e',
      'code-128',
      'code-39',
      'itf',
      'codabar',
      'qr',
    ],
    onCodeScanned: (codes) => {
      if (handled.current) return;
      const value = String(codes.find(({ value }) => value)?.value || '').trim();
      if (!value) return;
      handled.current = true;
      onScanned(value);
    },
  });

  if (!hasPermission) {
    return (
      <View style={styles.page}>
        <Text style={styles.title}>Camera permission required</Text>
        <Pressable style={styles.primaryButton} onPress={requestPermission}>
          <Text style={styles.primaryButtonText}>Allow Camera</Text>
        </Pressable>
        <Pressable onPress={onClose}><Text style={styles.cancel}>Cancel</Text></Pressable>
      </View>
    );
  }

  if (!device) {
    return <View style={styles.page}><Text style={styles.title}>Camera unavailable</Text></View>;
  }

  return (
    <View style={styles.page}>
      <Camera
        style={StyleSheet.absoluteFill}
        device={device}
        isActive
        codeScanner={codeScanner}
      />
      <View style={styles.scrim} />
      <View style={styles.header}>
        <Pressable onPress={onClose} style={styles.closeButton}>
          <Text style={styles.closeText}>×</Text>
        </Pressable>
        <Text style={styles.headerTitle}>Scan product barcode</Text>
      </View>
      <View style={styles.scanFrame}>
        <View style={[styles.corner, styles.topLeft]} />
        <View style={[styles.corner, styles.topRight]} />
        <View style={[styles.corner, styles.bottomLeft]} />
        <View style={[styles.corner, styles.bottomRight]} />
        <View style={styles.scanLine} />
      </View>
      <View style={styles.hintCard}>
        <Text style={styles.hintTitle}>Place barcode inside the frame</Text>
        <Text style={styles.hintText}>Images can be captured continuously after detection.</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#05090c', alignItems: 'center', justifyContent: 'center' },
  scrim: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(0,0,0,0.25)' },
  header: { position: 'absolute', top: 34, left: 18, right: 18, flexDirection: 'row', alignItems: 'center' },
  closeButton: { width: 46, height: 46, borderRadius: 23, backgroundColor: 'rgba(0,0,0,0.62)', alignItems: 'center', justifyContent: 'center' },
  closeText: { color: '#fff', fontSize: 36, lineHeight: 39, fontWeight: '300' },
  headerTitle: { color: '#fff', fontSize: 20, fontWeight: '700', marginLeft: 16 },
  scanFrame: { width: '82%', height: 220, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.08)' },
  corner: { position: 'absolute', width: 42, height: 42, borderColor: '#27b4ed' },
  topLeft: { left: 0, top: 0, borderLeftWidth: 5, borderTopWidth: 5, borderTopLeftRadius: 18 },
  topRight: { right: 0, top: 0, borderRightWidth: 5, borderTopWidth: 5, borderTopRightRadius: 18 },
  bottomLeft: { left: 0, bottom: 0, borderLeftWidth: 5, borderBottomWidth: 5, borderBottomLeftRadius: 18 },
  bottomRight: { right: 0, bottom: 0, borderRightWidth: 5, borderBottomWidth: 5, borderBottomRightRadius: 18 },
  scanLine: { position: 'absolute', left: 18, right: 18, top: '50%', height: 2, backgroundColor: '#27b4ed' },
  hintCard: { position: 'absolute', bottom: 54, left: 24, right: 24, padding: 18, borderRadius: 16, backgroundColor: 'rgba(3,15,22,0.82)', alignItems: 'center' },
  hintTitle: { color: '#fff', fontSize: 17, fontWeight: '700' },
  hintText: { color: '#c8d6dc', fontSize: 13, marginTop: 6, textAlign: 'center' },
  title: { color: '#fff', fontSize: 20, fontWeight: '700', marginBottom: 24 },
  primaryButton: { backgroundColor: '#168fbe', borderRadius: 12, paddingHorizontal: 24, paddingVertical: 14 },
  primaryButtonText: { color: '#fff', fontWeight: '700' },
  cancel: { color: '#fff', marginTop: 22 },
});
