import { StatusBar } from 'react-native';
import { CameraScreen } from '../screens/CameraScreen';
import { CropScreen } from '../screens/CropScreen';
import { ReviewScreen } from '../screens/ReviewScreen';
import { useAudit } from '../context/AuditContext';

export function AuditFlow() {
  const { step } = useAudit();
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
      <StatusBar hidden />
      {screen}
    </>
  );
}
