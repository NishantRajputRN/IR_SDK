import { TurboModuleRegistry, type TurboModule } from 'react-native';

export interface Spec extends TurboModule {
  multiply(a: number, b: number): number;
  persistFile(uri: string): Promise<string>;
  deleteFile(uri: string): Promise<boolean>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('IrSdk');
