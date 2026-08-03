import { Text, View, StyleSheet } from 'react-native';
import { openAuditSDK } from 'ir-sdk';


export default function App() {
  // export { openAuditSDK } from './ir-sdk/index';
  return openAuditSDK()
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
