import { AuditFlow } from './AuditFlow';
import { AuditProvider, type AuditSDKConfig } from '../context/AuditContext';
import { SafeAreaProvider } from 'react-native-safe-area-context';

export type AuditSDKProps = AuditSDKConfig;

export function AuditSDK(props: AuditSDKProps) {
  return (
    <SafeAreaProvider>
      <AuditProvider {...props}>
        <AuditFlow />
      </AuditProvider>
    </SafeAreaProvider>
  );
}

export default AuditSDK;
