import { StyleSheet, View } from 'react-native';
import { AuditSDK } from 'ir-sdk';

export default function App() {
  return (
    <View style={styles.container}>
      <AuditSDK
        metadata={{
          storeName: 'Demo Store',
          shelfType: 'Primary Shelf',
          imageCounter: 1,
        }}
        onComplete={(result) => {
          console.log('Audit complete:', result);
        }}
        onClose={() => {
          console.log('Audit closed');
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});
