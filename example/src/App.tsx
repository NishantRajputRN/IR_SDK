import { useState } from 'react';
import { Button, Image, StyleSheet, Text, View } from 'react-native';
import { IRLogin, IRSessionHost } from 'ir-sdk';

export default function App() {
  const [sessionImages, setSessionImages] = useState<string[]>([]);

  const startSession = async () => {
    const images = await IRLogin.StartIRSession({
      metadata: {
        storeName: 'Demo Store',
        shelfType: 'Primary Shelf',
        imageCounter: 1,
      },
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
