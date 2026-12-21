import { useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  Camera,
  useCameraDevice,
  useCameraPermission,
  usePhotoOutput,
} from 'react-native-vision-camera';
import { useBarcodeScannerOutput, type TargetBarcodeFormat } from 'react-native-vision-camera-barcode-scanner';
import IrSdk from '../../NativeIrSdk';
import { imageProcessing } from '../native/ImageProcessing';
import { checkCompetitorGtinExists } from '../services/competitorGtin';

const PRODUCT_BARCODE_TYPES = ['ean-8', 'ean-13', 'upc-a', 'code-128', 'itf'] satisfies TargetBarcodeFormat[];

function getGtinValidationError(value: string) {
  if (!/^\d+$/.test(value)) return 'Barcode must contain numbers only.';
  if (value.length < 8 || value.length > 14) {
    return 'Barcode must contain 8 to 14 digits.';
  }
  return '';
}

export function BarcodeScannerScreen({
  onScanned,
  onExistingGtin,
  onClose,
  gtinListUrl,
  gtinProjectId,
  capturedGtins = [],
  allowManualEntry = true,
}: {
  onScanned: (
    gtin: string,
    existing?: boolean,
    barcodeImageUri?: string
  ) => void;
  onExistingGtin?: (gtin: string) => void;
  onClose: () => void;
  gtinListUrl?: string;
  gtinProjectId?: string;
  capturedGtins?: string[];
  allowManualEntry?: boolean;
}) {
  const device = useCameraDevice('back');
  const photoOutput = usePhotoOutput();
  const { hasPermission, requestPermission } = useCameraPermission();
  const handled = useRef(false);
  const [checking, setChecking] = useState(false);
  const [duplicateGtin, setDuplicateGtin] = useState('');
  const [scanError, setScanError] = useState('');
  const [pendingGtin, setPendingGtin] = useState('');
  const [pendingGtinExists, setPendingGtinExists] = useState(false);
  const [manualGtin, setManualGtin] = useState('');
  const [manualEntryVisible, setManualEntryVisible] = useState(false);
  const [pendingBarcodeImageUri, setPendingBarcodeImageUri] = useState('');
  const [duplicateBarcodeImageUri, setDuplicateBarcodeImageUri] = useState('');
  const captureInProgress = useRef(false);
  const retryAfter = useRef(0);
  const [photoStage, setPhotoStage] = useState<'capturing' | 'checking-blur'>();
  const photoStatus = photoStage === 'checking-blur'
    ? 'Checking barcode photo for blur…'
    : photoStage === 'capturing'
      ? 'Capturing barcode photo…'
      : checking ? 'Checking product…' : undefined;

  const validateScannedGtin = async (
    value: string,
    barcodeImageUri?: string
  ) => {
    const validationError = getGtinValidationError(value);
    if (validationError) {
      setScanError(validationError);
      return;
    }
    setChecking(true);
    try {
      const result = await checkCompetitorGtinExists(
        value,
        gtinListUrl,
        gtinProjectId
      );
      if (result.exists) {
        if (onExistingGtin) {
          onExistingGtin(value);
          return;
        }
        setDuplicateBarcodeImageUri(barcodeImageUri || '');
        setDuplicateGtin(value);
        return;
      }
      onScanned(value, false, barcodeImageUri);
    } catch (error) {
      console.error('[IR SDK][Competitor GTIN] Validation failed', error);
      handled.current = false;
    } finally {
      setChecking(false);
    }
  };

  const scanAnotherProduct = () => {
    setDuplicateGtin('');
    setDuplicateBarcodeImageUri('');
    setPendingBarcodeImageUri('');
    setPendingGtin('');
    setPendingGtinExists(false);
    handled.current = false;
  };

  const captureMoreImages = () =>
    onScanned(duplicateGtin, true, duplicateBarcodeImageUri || undefined);

  const confirmScannedBarcode = () => {
    if (!pendingBarcodeImageUri) {
      setScanError('Barcode photo was not captured. Retry the photo before continuing.');
      return;
    }
    const value = pendingGtin.trim();
    const validationError = getGtinValidationError(value);
    if (validationError) {
      setScanError(validationError);
      setPendingGtin('');
      setPendingBarcodeImageUri('');
      handled.current = false;
      return;
    }
    setPendingGtin('');
    if (pendingGtinExists) {
      if (onExistingGtin) {
        onExistingGtin(value);
        return;
      }
      setDuplicateBarcodeImageUri(pendingBarcodeImageUri);
      setDuplicateGtin(value);
      return;
    }
    onScanned(value, false, pendingBarcodeImageUri || undefined);
  };

  const editScannedBarcode = () => {
    if (!allowManualEntry) {
      setPendingGtin('');
      setPendingBarcodeImageUri('');
      setScanError('');
      handled.current = false;
      return;
    }
    setManualGtin(pendingGtin);
    setPendingGtin('');
    setManualEntryVisible(true);
  };

  const submitManualBarcode = () => {
    if (!pendingBarcodeImageUri) {
      setScanError('Barcode photo was not captured. Scan the barcode again to capture it.');
      setManualEntryVisible(false);
      setManualGtin('');
      handled.current = false;
      return;
    }
    const value = manualGtin.trim();
    const validationError = getGtinValidationError(value);
    if (validationError) {
      setScanError(validationError);
      return;
    }
    setScanError('');
    setManualEntryVisible(false);
    void validateScannedGtin(value, pendingBarcodeImageUri || undefined);
  };

  const captureBarcodePhoto = async (gtin: string) => {
    if (captureInProgress.current) return;
    captureInProgress.current = true;
    setPhotoStage('capturing');
    setPendingBarcodeImageUri('');
    setScanError('');
    let imageUri: string | undefined;
    let accepted = false;
    try {
      const photo = await photoOutput.capturePhotoToFile({
        flashMode: 'off',
        enableShutterSound: false,
        enableDistortionCorrection: false,
      }, {});
      imageUri = `file://${photo.filePath}`;
      setPhotoStage('checking-blur');
      const blur = await imageProcessing.analyzeBlur(imageUri);
      if (blur.isBlurry) {
        setScanError('Barcode photo is blurry. Keep the barcode in frame for another photo.');
        return;
      }
      const expectedOrientation = photo.orientation === 'left' || photo.orientation === 'right'
        ? 'landscape'
        : 'portrait';
      const exifOrientationTag = await IrSdk.ensureExifOrientation(
        imageUri,
        expectedOrientation,
        photo.width,
        photo.height
      );
      accepted = true;
      setPendingBarcodeImageUri(imageUri);
      console.info('[IR SDK][Competitor GTIN] Barcode photo captured', {
        gtin,
        width: photo.width,
        height: photo.height,
        expectedOrientation,
        exifOrientationTag,
      });
    } catch (error) {
      setScanError('Could not verify the barcode photo. Keep the barcode in frame.');
      console.warn(
        '[IR SDK][Competitor GTIN] Automatic barcode photo capture failed',
        error
      );
    } finally {
      if (!accepted) {
        if (imageUri) void IrSdk.deleteFile(imageUri).catch(() => undefined);
        // Let autofocus settle before accepting another scan for the retake.
        retryAfter.current = Date.now() + 700;
        handled.current = false;
      }
      captureInProgress.current = false;
      setPhotoStage(undefined);
    }
  };

  const checkGtinThenCapture = async (gtin: string) => {
    setChecking(true);
    const normalizedGtin = String(gtin || '').trim();
    const existsInCapturedProducts = capturedGtins.some(
      (capturedGtin) => String(capturedGtin || '').trim() === normalizedGtin
    );
    let existsInMasterList = false;
    try {
      const result = await checkCompetitorGtinExists(
        normalizedGtin,
        gtinListUrl,
        gtinProjectId
      );
      existsInMasterList = result.exists;
      console.info('[IR SDK][Competitor GTIN] Pre-capture check', {
        gtin: normalizedGtin,
        existsInCapturedProducts,
        existsInMasterList,
        source: result.source,
      });
    } catch (error) {
      console.warn('[IR SDK][Competitor GTIN] Master-list pre-capture check failed', {
        gtin: normalizedGtin,
        existsInCapturedProducts,
        error,
      });
    } finally {
      setChecking(false);
    }

    setPendingGtinExists(existsInCapturedProducts || existsInMasterList);
    setPendingGtin(normalizedGtin);
    await captureBarcodePhoto(normalizedGtin);
  };

  const codeScanner = useBarcodeScannerOutput({
    barcodeFormats: PRODUCT_BARCODE_TYPES,
    onError: (error) => console.warn('[IR SDK][Competitor GTIN] Barcode scanner failed', error),
    onBarcodeScanned: (codes) => {
      if (handled.current || Date.now() < retryAfter.current) return;
      const productBarcode = codes.find(({ format }) =>
        PRODUCT_BARCODE_TYPES.includes(
          format as (typeof PRODUCT_BARCODE_TYPES)[number]
        )
      );
      // Android scanners can occasionally report formats outside the requested
      // list. Never accept QR (or any other 2D format) at callback level.
      if (!productBarcode) return;

      const value = String(productBarcode.rawValue || '').trim();
      const validationError = getGtinValidationError(value);
      if (validationError) {
        setScanError(validationError);
        return;
      }
      setScanError('');
      handled.current = true;
      if (value === pendingGtin && !pendingBarcodeImageUri) {
        void captureBarcodePhoto(value);
      } else {
        void checkGtinThenCapture(value);
      }
    },
  });

  const outputs = useMemo(() => [photoOutput, codeScanner], [photoOutput, codeScanner]);

  if (!hasPermission) {
    return (
      <View style={styles.page}>
        <Text style={styles.title}>Camera permission required</Text>
        <Pressable style={styles.primaryButton} onPress={requestPermission}>
          <Text style={styles.primaryButtonText}>Allow Camera</Text>
        </Pressable>
        <Pressable onPress={onClose}><Text style={styles.cancel}>Cancel</Text></Pressable>
      </View>
    );
  }

  if (!device) {
    return <View style={styles.page}><Text style={styles.title}>Camera unavailable</Text></View>;
  }

  return (
    <View style={styles.page}>
      <Camera
        style={StyleSheet.absoluteFill}
        device={device}
        isActive
        outputs={outputs}
      />
      <View style={styles.scrim} />
      <View style={styles.header}>
        <Pressable onPress={onClose} style={styles.closeButton}>
          <Text style={styles.closeText}>×</Text>
        </Pressable>
        <Text style={styles.headerTitle}>Scan product barcode</Text>
      </View>
      <View style={styles.scanFrame}>
        <View style={[styles.corner, styles.topLeft]} />
        <View style={[styles.corner, styles.topRight]} />
        <View style={[styles.corner, styles.bottomLeft]} />
        <View style={[styles.corner, styles.bottomRight]} />
        <View style={styles.scanLine} />
      </View>
      <View style={styles.hintCard}>
        {photoStatus && <ActivityIndicator color="#27b4ed" />}
        <Text style={styles.hintTitle}>
          {photoStatus || 'Place barcode inside the frame'}
        </Text>
        <Text style={scanError ? styles.scanErrorText : styles.hintText}>
          {scanError || 'A barcode photo is captured automatically after scanning.'}
        </Text>
      </View>
      {!!pendingGtin && !!pendingBarcodeImageUri && !photoStage && !checking && (
        <View style={styles.validationOverlay}>
          <View style={styles.duplicateCard}>
            <Text style={styles.confirmationEyebrow}>BARCODE DETECTED</Text>
            <Text style={styles.confirmationNumber}>{pendingGtin}</Text>
            <Text style={styles.duplicateText}>Is this barcode number correct?</Text>
            <View style={styles.confirmationActions}>
              <Pressable
                style={[styles.confirmationButton, styles.noButton]}
                onPress={editScannedBarcode}
              >
                <Text style={styles.noButtonText}>No</Text>
              </Pressable>
              <Pressable
                style={[styles.confirmationButton, styles.yesButton]}
                onPress={confirmScannedBarcode}
              >
                <Text style={styles.primaryButtonText}>Yes, confirm</Text>
              </Pressable>
            </View>
          </View>
        </View>
      )}
      {allowManualEntry && manualEntryVisible && (
        <View style={styles.validationOverlay}>
          <View style={styles.duplicateCard}>
            <Text style={styles.duplicateTitle}>Enter barcode number</Text>
            <Text style={styles.duplicateText}>Enter the numeric barcode printed on the product.</Text>
            <TextInput
              autoFocus
              keyboardType="number-pad"
              maxLength={14}
              onChangeText={(value) => {
                setManualGtin(value.replace(/\D/g, ''));
                setScanError('');
              }}
              placeholder="8–14 digits"
              placeholderTextColor="#91a1aa"
              style={styles.barcodeInput}
              value={manualGtin}
            />
            {!!scanError && <Text style={styles.manualError}>{scanError}</Text>}
            <Pressable style={[styles.primaryButton, styles.fullWidthButton]} onPress={submitManualBarcode}>
              <Text style={styles.primaryButtonText}>Continue</Text>
            </Pressable>
          </View>
        </View>
      )}
      {!!duplicateGtin && (
        <View style={styles.validationOverlay}>
          <View style={styles.duplicateCard}>
            <View style={styles.warningCircle}><Text style={styles.warningIcon}>!</Text></View>
            <Text style={styles.duplicateTitle}>This product already exists</Text>
            <Text style={styles.duplicateText}>Do you want to capture more images for GTIN {duplicateGtin}?</Text>
            <Pressable style={styles.primaryButton} onPress={captureMoreImages}>
              <Text style={styles.primaryButtonText}>Capture more images</Text>
            </Pressable>
            <Pressable style={styles.secondaryButton} onPress={scanAnotherProduct}>
              <Text style={styles.secondaryButtonText}>Scan another product</Text>
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#05090c', alignItems: 'center', justifyContent: 'center' },
  scrim: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(0,0,0,0.25)' },
  header: { position: 'absolute', top: 34, left: 18, right: 18, flexDirection: 'row', alignItems: 'center' },
  closeButton: { width: 46, height: 46, borderRadius: 23, backgroundColor: 'rgba(0,0,0,0.62)', alignItems: 'center', justifyContent: 'center' },
  closeText: { color: '#fff', fontSize: 36, lineHeight: 39, fontWeight: '300' },
  headerTitle: { color: '#fff', fontSize: 20, fontWeight: '700', marginLeft: 16 },
  scanFrame: { width: '82%', height: 220, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.08)' },
  corner: { position: 'absolute', width: 42, height: 42, borderColor: '#27b4ed' },
  topLeft: { left: 0, top: 0, borderLeftWidth: 5, borderTopWidth: 5, borderTopLeftRadius: 18 },
  topRight: { right: 0, top: 0, borderRightWidth: 5, borderTopWidth: 5, borderTopRightRadius: 18 },
  bottomLeft: { left: 0, bottom: 0, borderLeftWidth: 5, borderBottomWidth: 5, borderBottomLeftRadius: 18 },
  bottomRight: { right: 0, bottom: 0, borderRightWidth: 5, borderBottomWidth: 5, borderBottomRightRadius: 18 },
  scanLine: { position: 'absolute', left: 18, right: 18, top: '50%', height: 2, backgroundColor: '#27b4ed' },
  hintCard: { position: 'absolute', bottom: 54, left: 24, right: 24, padding: 18, borderRadius: 16, backgroundColor: 'rgba(3,15,22,0.82)', alignItems: 'center' },
  hintTitle: { color: '#fff', fontSize: 17, fontWeight: '700' },
  hintText: { color: '#c8d6dc', fontSize: 13, marginTop: 6, textAlign: 'center' },
  scanErrorText: { color: '#ff8a8a', fontSize: 13, fontWeight: '700', marginTop: 6, textAlign: 'center' },
  title: { color: '#fff', fontSize: 20, fontWeight: '700', marginBottom: 24 },
  primaryButton: { backgroundColor: '#168fbe', borderRadius: 12, paddingHorizontal: 24, paddingVertical: 14 },
  primaryButtonText: { color: '#fff', fontWeight: '700' },
  secondaryButton: { marginTop: 12, paddingHorizontal: 18, paddingVertical: 10 },
  secondaryButtonText: { color: '#168fbe', fontWeight: '700' },
  cancel: { color: '#fff', marginTop: 22 },
  validationOverlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(0,0,0,0.64)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  duplicateCard: { width: '100%', maxWidth: 350, borderRadius: 22, padding: 24, backgroundColor: '#fff', alignItems: 'center' },
  warningCircle: { width: 58, height: 58, borderRadius: 29, backgroundColor: '#fff0e8', alignItems: 'center', justifyContent: 'center' },
  warningIcon: { color: '#dc5c24', fontSize: 34, lineHeight: 38, fontWeight: '800' },
  duplicateTitle: { marginTop: 16, color: '#253742', fontSize: 20, fontWeight: '800', textAlign: 'center' },
  duplicateText: { marginTop: 8, marginBottom: 22, color: '#677b87', fontSize: 14, lineHeight: 20, textAlign: 'center' },
  confirmationEyebrow: { color: '#168fbe', fontSize: 11, fontWeight: '900', letterSpacing: 1.4 },
  confirmationNumber: { color: '#1d303b', fontSize: 25, fontWeight: '900', letterSpacing: 1.2, marginTop: 10 },
  confirmationActions: { width: '100%', flexDirection: 'row', gap: 10 },
  confirmationButton: { flex: 1, minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  noButton: { borderWidth: 1, borderColor: '#b9c7ce', backgroundColor: '#f3f7f9' },
  noButtonText: { color: '#405560', fontWeight: '800' },
  yesButton: { backgroundColor: '#168fbe' },
  barcodeInput: { width: '100%', height: 52, borderWidth: 1.5, borderColor: '#8bc9e2', borderRadius: 12, paddingHorizontal: 15, color: '#1d303b', fontSize: 18, fontWeight: '700', letterSpacing: 1 },
  manualError: { alignSelf: 'flex-start', color: '#c43d3d', fontSize: 12, fontWeight: '700', marginTop: 7 },
  fullWidthButton: { width: '100%', alignItems: 'center', marginTop: 16 },
});
