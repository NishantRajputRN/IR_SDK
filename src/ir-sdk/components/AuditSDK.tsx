// import { GestureHandlerRootView } from 'react-native-gesture-handler';
// import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuditFlow } from './AuditFlow';
import {
  AuditProvider,
  type AuditSDKConfig,
} from '../context/AuditContext';

export type AuditSDKProps = AuditSDKConfig;

export function AuditSDK(props: AuditSDKProps) {
  return (
    // <GestureHandlerRootView style={{ flex: 1 }}>
    //   <SafeAreaProvider>
        <AuditProvider {...props}>
          <AuditFlow />
        </AuditProvider>
    //   </SafeAreaProvider>
    // </GestureHandlerRootView>
  );
}

export default AuditSDK;
