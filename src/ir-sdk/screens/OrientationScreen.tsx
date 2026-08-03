import {StyleSheet, Text, View} from 'react-native';
import Orientation from 'react-native-orientation-locker';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import type {RootStackParams} from '../navigation/AppNavigator';
import {ActionButton} from '../components/ui';
import {useAppDispatch, useAppSelector} from '../store/hooks';
import {setOrientation} from '../store/auditSlice';

type Props = NativeStackScreenProps<RootStackParams, 'Orientation'>;

export function OrientationScreen({navigation}: Props) {
  const dispatch = useAppDispatch();
  const orientation = useAppSelector(s => s.audit.orientation);
  const choose = (next: 'portrait' | 'landscape') => {
    dispatch(setOrientation(next));
    if (next === 'landscape') {
      Orientation.lockToLandscape();
    } else {
      Orientation.lockToPortrait();
    }
    navigation.navigate('Camera');
  };

  return <View style={styles.page}><Text style={styles.kicker}>SHELF AUDIT</Text><Text style={styles.title}>Choose picture{`\n`}orientation</Text><Text style={styles.help}>Place the camera facing the shelf. Sensor calibration will begin when the camera opens.</Text><View style={styles.cards}><ActionButton label={`▯\nPortrait${orientation === 'portrait' ? '  ✓' : ''}`} onPress={() => choose('portrait')} /><ActionButton label={`▭\nLandscape${orientation === 'landscape' ? '  ✓' : ''}`} onPress={() => choose('landscape')} variant="secondary" /></View><Text style={styles.note}>Your selected orientation is locked for this capture.</Text></View>;
}

const styles = StyleSheet.create({page: {flex: 1, backgroundColor: '#5926bc', padding: 32, justifyContent: 'center'}, kicker: {color: '#cfc0ff', fontWeight: '800', letterSpacing: 2}, title: {color: '#fff', fontSize: 38, lineHeight: 44, fontWeight: '900', marginTop: 14}, help: {color: '#fff', backgroundColor: 'rgba(255,255,255,.15)', padding: 18, borderRadius: 18, lineHeight: 22, marginTop: 32}, cards: {gap: 16, marginTop: 32}, note: {color: '#d9cdf5', fontSize: 14, textAlign: 'center', marginTop: 22}});
