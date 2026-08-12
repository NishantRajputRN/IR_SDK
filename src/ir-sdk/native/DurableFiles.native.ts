import IrSdk from '../../NativeIrSdk';

export const durableFiles = {
  persist: (uri: string) => IrSdk.persistFile(uri),
  delete: (uri: string) => IrSdk.deleteFile(uri),
};
