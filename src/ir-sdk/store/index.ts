import {configureStore} from '@reduxjs/toolkit';
import audit from './auditSlice';
export const store = configureStore({reducer: {audit}});
export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
