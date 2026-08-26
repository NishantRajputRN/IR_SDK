import { CameraScreen } from '../screens/CameraScreen';
import { CropScreen } from '../screens/CropScreen';
import { ReviewScreen } from '../screens/ReviewScreen';
import { useAudit } from '../context/AuditContext';

export function AuditFlow() {
  const { step } = useAudit();

  switch (step) {
    case 'camera':
      return <CameraScreen />;
    case 'crop':
      return <CropScreen />;
    case 'blur':
      return <CropScreen />;
    case 'review':
      return <ReviewScreen />;
    default:
      return <CameraScreen />;
  }
}
