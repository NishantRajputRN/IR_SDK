import { useState } from 'react';
import { Button, Image, StyleSheet, Text, View } from 'react-native';
import { IRLogin, IRSessionHost } from 'ir-sdk';

export default function App() {
  const [sessionImages, setSessionImages] = useState<string[]>([]);

  const startSession = async () => {
    const images = await IRLogin.StartIRSession({
      metadata: JSON.stringify({
        parinaam_id: 1,
        shop_name: 'Apollo-Test store 1',
        shop_address: 'Kalka ji',
        retailer: 'Apollo',
        account: 'Apollo',
        state: 'Uttar Pradesh',
        city: 'Agra',
        username: 'testmer',
        asset_type: 'Primary Shelf',
        branding: 'yes',
        region: 'south',
        gyro_horizontal: '1.3',
        gyro_vertical: '-19.349998',
        gyro_z: '-14.25',
        is_wide_angle: 0,
        device_name: 'INFINIX_Infinix-X6857B',
        device_id: '',
        os: 'android',
      }),
      app_version: '1.5.4.2',
      user_id: 'testmer2',
      store_id: '1',
      project_id: '58893',
      app_id: '579588bc-7feb-4331-be12-267d1e095441',
      category_id: '512',
      category_name: 'Shampoo',
      sub_category: 'Shampoo',
      shelf_type: 'Primary Shelf',
    });
    setSessionImages(images);
  };

  return (
    <View style={styles.container}>
      <Text style={styles.title}>IR SDK Example</Text>
      <Button title="Start IR session" onPress={startSession} />
      {sessionImages.map((uri) => (
        <Image key={uri} source={{ uri }} style={styles.image} />
      ))}
      <IRSessionHost />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 24,
    justifyContent: 'center',
    gap: 20,
  },
  title: { fontSize: 24, fontWeight: '700', textAlign: 'center' },
  image: { width: '100%', height: 240, resizeMode: 'contain' },
});
