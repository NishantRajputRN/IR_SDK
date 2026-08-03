import React from 'react';
import {AuditSDK} from './components/AuditSDK';

export {AuditSDK, default as AuditSDKDefault} from './components/AuditSDK';
export {ActionButton, IconButton} from './components/ui';
export type {RootStackParams} from './navigation/AppNavigator';
export type {
  CaptureOrientation,
  CropRect,
  BlurResult,
  UploadStatus,
  AuditMetadata,
} from './types/audit';
export {store} from './store';
export type {RootState, AppDispatch} from './store';

export function openAuditSDK() {
  return AuditSDK;
}
