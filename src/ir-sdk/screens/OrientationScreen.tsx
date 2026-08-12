import { Pressable, StyleSheet, Text, View } from 'react-native';
import Orientation from 'react-native-orientation-locker';
import { useAudit } from '../context/AuditContext';

export function OrientationScreen() {
  const { orientation, setOrientation, goToStep } = useAudit();

  const choose = (next: 'portrait' | 'landscape') => {
    setOrientation(next);
    if (next === 'landscape') Orientation.lockToLandscape();
    else Orientation.lockToPortrait();
    goToStep('camera');
  };

  return (
    <View style={styles.page}>
      <View style={styles.glowTop} />
      <View style={styles.glowBottom} />
      <View style={styles.content}>
        <View style={styles.badge}>
          <Text style={styles.badgeIcon}>▣</Text>
          <Text style={styles.badgeText}>SHELF AUDIT</Text>
        </View>
        <Text style={styles.title}>Choose picture{`\n`}orientation</Text>
        <View style={styles.helpCard}>
          <View style={styles.cameraIconWrap}>
            <Text style={styles.cameraIcon}>▣</Text>
          </View>
          <Text style={styles.help}>
            Place the camera facing the shelf. Sensor calibration will begin
            when the camera opens.
          </Text>
        </View>
        <View style={styles.cards}>
          <Pressable
            onPress={() => choose('portrait')}
            style={[
              styles.orientationButton,
              orientation === 'portrait' && styles.selectedButton,
            ]}
          >
            <Text
              style={[
                styles.orientationIcon,
                orientation === 'portrait' && styles.selectedText,
              ]}
            >
              ▯
            </Text>
            <Text
              style={[
                styles.orientationText,
                orientation === 'portrait' && styles.selectedText,
              ]}
            >
              Portrait
            </Text>
            {orientation === 'portrait' && <Text style={styles.check}>✓</Text>}
          </Pressable>
          <Pressable
            onPress={() => choose('landscape')}
            style={[
              styles.orientationButton,
              orientation === 'landscape' && styles.selectedButton,
            ]}
          >
            <Text
              style={[
                styles.orientationIcon,
                orientation === 'landscape' && styles.selectedText,
              ]}
            >
              ▭
            </Text>
            <Text
              style={[
                styles.orientationText,
                orientation === 'landscape' && styles.selectedText,
              ]}
            >
              Landscape
            </Text>
            {orientation === 'landscape' && <Text style={styles.check}>✓</Text>}
          </Pressable>
        </View>
        <Text style={styles.note}>
          Your selected orientation is locked for this capture.
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#198fc3', overflow: 'hidden' },
  glowTop: {
    position: 'absolute',
    width: 360,
    height: 360,
    borderRadius: 180,
    backgroundColor: '#55c9ee',
    opacity: 0.55,
    top: -150,
    right: -120,
  },
  glowBottom: {
    position: 'absolute',
    width: 420,
    height: 420,
    borderRadius: 210,
    backgroundColor: '#086b9e',
    opacity: 0.38,
    bottom: -220,
    left: -180,
  },
  content: { flex: 1, padding: 30, justifyContent: 'center' },
  badge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(255,255,255,.2)',
    borderRadius: 18,
    paddingHorizontal: 13,
    paddingVertical: 7,
  },
  badgeIcon: { color: '#fff', fontSize: 15 },
  badgeText: { color: '#eafbff', fontWeight: '800', letterSpacing: 1.7 },
  title: {
    color: '#fff',
    fontSize: 38,
    lineHeight: 44,
    fontWeight: '900',
    marginTop: 20,
  },
  helpCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: '#fff',
    padding: 18,
    borderRadius: 22,
    marginTop: 30,
    shadowColor: '#075782',
    shadowOpacity: 0.22,
    shadowRadius: 12,
    elevation: 5,
  },
  cameraIconWrap: {
    width: 45,
    height: 45,
    borderRadius: 14,
    backgroundColor: '#e5f6fc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cameraIcon: { color: '#168aba', fontSize: 25 },
  help: { color: '#31596b', lineHeight: 21, flex: 1, fontSize: 15 },
  cards: { gap: 13, marginTop: 26 },
  orientationButton: {
    minHeight: 72,
    borderRadius: 22,
    paddingHorizontal: 22,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,.8)',
  },
  selectedButton: { backgroundColor: '#096f9f', borderColor: '#8fe4ff' },
  orientationIcon: { color: '#168aba', fontSize: 31, width: 52 },
  orientationText: {
    color: '#244d60',
    fontSize: 18,
    fontWeight: '800',
    flex: 1,
  },
  selectedText: { color: '#fff' },
  check: { color: '#fff', fontSize: 24, fontWeight: '900' },
  note: {
    color: '#e3f7ff',
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    marginTop: 22,
  },
});
