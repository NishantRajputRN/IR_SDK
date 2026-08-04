import { OrientationScreen } from '../screens/OrientationScreen';
import { CameraScreen } from '../screens/CameraScreen';
import { CropScreen } from '../screens/CropScreen';
import { BlurScreen } from '../screens/BlurScreen';
import { ReviewScreen } from '../screens/ReviewScreen';
import { useAudit } from '../context/AuditContext';

export function AuditFlow() {
  const { step } = useAudit();

  switch (step) {
    case 'orientation':
      return <OrientationScreen />;
    case 'camera':
      return <CameraScreen />;
    case 'crop':
      return <CropScreen />;
    case 'blur':
      return <BlurScreen />;
    case 'review':
      return <ReviewScreen />;
    default:
      return <OrientationScreen />;
  }
}
