import { useEffect } from 'react';
import { AppState, Dimensions, StatusBar } from 'react-native';
import { CameraScreen } from '../screens/CameraScreen';
import { CropScreen } from '../screens/CropScreen';
import { ReviewScreen } from '../screens/ReviewScreen';
import { useAudit } from '../context/AuditContext';

export function AuditFlow() {
  const { step } = useAudit();

  useEffect(() => {
    const hidePhoneStatusBar = () => StatusBar.setHidden(true, 'none');
    hidePhoneStatusBar();

    const dimensionsSubscription = Dimensions.addEventListener(
      'change',
      hidePhoneStatusBar
    );
    const appStateSubscription = AppState.addEventListener(
      'change',
      (state) => {
        if (state === 'active') hidePhoneStatusBar();
      }
    );

    return () => {
      dimensionsSubscription.remove();
      appStateSubscription.remove();
      StatusBar.setHidden(false, 'none');
    };
  }, []);

  let screen;

  switch (step) {
    case 'camera':
      screen = <CameraScreen />;
      break;
    case 'crop':
      screen = <CropScreen />;
      break;
    case 'blur':
      screen = <CropScreen />;
      break;
    case 'review':
      screen = <ReviewScreen />;
      break;
    default:
      screen = <CameraScreen />;
  }

  return (
    <>
      <StatusBar hidden translucent backgroundColor="transparent" />
      {screen}
    </>
  );
}
