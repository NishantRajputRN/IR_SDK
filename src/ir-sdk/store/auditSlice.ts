import {createSlice} from '@reduxjs/toolkit';
import type {PayloadAction} from '@reduxjs/toolkit';
import type {AuditMetadata, BlurResult, CaptureOrientation, CropRect, UploadStatus} from '../types/audit';

type AuditState = {orientation: CaptureOrientation; imageUri?: string; crop?: CropRect; blur?: BlurResult; metadata: AuditMetadata; uploadStatus: UploadStatus; uploadProgress: number; error?: string};
const initialState: AuditState = {orientation: 'portrait', metadata: {storeName: 'ABRL SM Ayyappa Nagar Bangalore', shelfType: 'Primary Shelf · Female Skin Care', imageCounter: 1}, uploadStatus: 'idle', uploadProgress: 0};
const auditSlice = createSlice({name: 'audit', initialState, reducers: {
  setOrientation: (state, action: PayloadAction<CaptureOrientation>) => {state.orientation = action.payload;},
  setImage: (state, action: PayloadAction<string>) => {state.imageUri = action.payload; state.crop = undefined; state.blur = undefined; state.uploadStatus = 'idle';},
  replaceImage: (state, action: PayloadAction<string>) => {state.imageUri = action.payload; state.blur = undefined; state.uploadStatus = 'idle';},
  setCrop: (state, action: PayloadAction<CropRect>) => {state.crop = action.payload;},
  setBlur: (state, action: PayloadAction<BlurResult>) => {state.blur = action.payload;},
  setUpload: (state, action: PayloadAction<{status: UploadStatus; progress?: number; error?: string}>) => {state.uploadStatus = action.payload.status; state.uploadProgress = action.payload.progress ?? state.uploadProgress; state.error = action.payload.error;},
  resetAudit: state => ({...initialState, orientation: state.orientation, metadata: {...state.metadata, imageCounter: state.metadata.imageCounter + 1}}),
}});
export const {setOrientation, setImage, replaceImage, setCrop, setBlur, setUpload, resetAudit} = auditSlice.actions;
export default auditSlice.reducer;
