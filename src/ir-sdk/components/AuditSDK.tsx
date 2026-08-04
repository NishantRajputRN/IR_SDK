import { AuditFlow } from './AuditFlow';
import { AuditProvider, type AuditSDKConfig } from '../context/AuditContext';

export type AuditSDKProps = AuditSDKConfig;

export function AuditSDK(props: AuditSDKProps) {
  return (
    <AuditProvider {...props}>
      <AuditFlow />
    </AuditProvider>
  );
}

export default AuditSDK;
