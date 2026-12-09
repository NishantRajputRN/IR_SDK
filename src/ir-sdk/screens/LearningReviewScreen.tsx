import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { BarcodeScannerScreen } from './BarcodeScannerScreen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  loadReviewDraft, saveReviewDraft, submitReviewDraft, reviewTimestamp, reviewUuid, validateReviewAnswer, isReviewFlagComplete, getIncompleteReviewRounds,
  type ReviewDraft, type ReviewFlag, type ReviewRound, type ReviewView,
} from '../services/activeLearning';

const labels: Record<string, string> = {
  correct: 'Yes, correct', wrong: 'Wrong product', scan_barcode: 'Scan at store',
  pick_candidate: 'Choose a suggested product', not_a_product: 'Not a product',
  box_wrong: 'Box needs correction', cant_find: "Can't find it",
  label_right: 'My earlier answer is right', model_right: 'New prediction is right',
  neither: 'Neither is right', all_boxed: 'Every product is boxed', mark_missing: 'Mark missed products',
};
function Region({ round, view, boxes, onPoint, onOpen, onSelect, selectedFlag }: {
  round: ReviewRound; view: ReviewView; boxes?: { view: ReviewView; label: string; flagId?: string }[]; selectedFlag?: string; onSelect?: (flagId: string) => void; onPoint?: (point: number[]) => void; onOpen?: () => void;
}) {
  const styles = useContext(LearningStyles);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [failed, setFailed] = useState(false);
  const image = round.flags.images.find(item => item.image_name === view.image_name);
  if (!image || image.width <= 0 || image.height <= 0) return <Text style={styles.text}>Photo unavailable.</Text>;
  const uri = image.image_url ?? 'https://shelfassure.parinaam.in/api/uploads/files/' +
    encodeURIComponent(image.bucket || 'cpmindia') + '/' +
    image.image_name.split('/').map(encodeURIComponent).join('/');
  const regions: { view: ReviewView; label: string; flagId?: string }[] = boxes ?? [{ view, label: '' }];
  return <Pressable accessibilityRole={onOpen || onSelect ? "button" : undefined} accessibilityLabel={onOpen ? "Open photo review" : undefined} disabled={(!onPoint && !onOpen && !onSelect) || failed} onLayout={event => setSize(event.nativeEvent.layout)}
    onPress={event => {
      if (onOpen) { onOpen(); return; }
      if (!size.width || !size.height) return;
      const x = event.nativeEvent.locationX / size.width * image.width;
      const y = event.nativeEvent.locationY / size.height * image.height;
      if (onSelect) {
        const hits = regions.filter(region => {
          const b = region.view.bbox;
          return region.flagId && b?.length === 4 && b.every(Number.isFinite) &&
            x >= b[0]! && x <= b[2]! && y >= b[1]! && y <= b[3]!;
        }).sort((a, b) => {
          const area = (v: ReviewView) => (v.bbox[2]! - v.bbox[0]!) * (v.bbox[3]! - v.bbox[1]!);
          return area(a.view) - area(b.view);
        });
        if (hits[0]?.flagId) onSelect(hits[0].flagId);
        return;
      }
      onPoint?.([Math.round(x), Math.round(y)]);
    }} style={{ aspectRatio: image.width / image.height, width: '100%', backgroundColor: '#e8eef2', borderRadius: 12, overflow: 'hidden' }}>
    <View pointerEvents="none" style={StyleSheet.absoluteFill}><Image style={StyleSheet.absoluteFill} source={{ uri }} resizeMode="stretch" onError={() => setFailed(true)} /></View>
    {failed && <Text style={styles.text}>Could not load photo. Connect to the internet and reopen.</Text>}
    {!failed && regions.map((region, index) => {
      const box = region.view.bbox;
      if (!Array.isArray(box) || box.length !== 4 || !box.every(Number.isFinite)) return null;
      return <View key={index} pointerEvents="none" style={{
        position: 'absolute', left: `${box[0]! / image.width * 100}%`,
        top: `${box[1]! / image.height * 100}%`, width: `${(box[2]! - box[0]!) / image.width * 100}%`,
        height: `${(box[3]! - box[1]!) / image.height * 100}%`, borderColor: selectedFlag === region.flagId ? '#ffce54' : '#16e6a1', borderWidth: selectedFlag === region.flagId ? 3 : 2, backgroundColor: selectedFlag === region.flagId ? 'rgba(255,206,84,0.18)' : 'rgba(22,230,161,0.08)',
      }} />;
    })}
  </Pressable>;
}

function Question({ round, flag, draft, number, onSave, onOpenProductMaster, uploadedGtin, onSelectAnswer }: {
  onOpenProductMaster?: (round: ReviewRound, flag: ReviewFlag) => void;
  onSelectAnswer: (answer: string) => void;
  uploadedGtin?: string;
  number: number; round: ReviewRound; flag: ReviewFlag; draft: ReviewDraft;
  onSave: (answer: string, fields?: Record<string, unknown>, skip?: boolean) => Promise<void>;
}) {
  const styles = useContext(LearningStyles);
  const [choice, setChoice] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [kindPickerOpen, setKindPickerOpen] = useState(false);
  const [issuePickerOpen, setIssuePickerOpen] = useState(false);
  const [scannedGtin, setScannedGtin] = useState('');
  const [points, setPoints] = useState<number[][]>([]);
  const [saving, setSaving] = useState(false);
  const predictionText = ['brand', 'family', 'variant', 'size', 'sku']
    .map(key => flag.prediction?.[key])
    .filter((value): value is string | number =>
      (typeof value === 'string' && value.trim().length > 0) || typeof value === 'number')
    .map(value => String(value).trim()).join(' · ');
  const existing = draft.answers.find(item => item.flag_id === flag.flag_id);
  const skipped = draft.skipped.some(item => item.flag_id === flag.flag_id);
  const save = async (answer: string, fields: Record<string, unknown> = {}, skip = false) => {
    if (saving) return;
    setSaving(true);
    try {
      await onSave(answer, fields, skip);
      setChoice(skip ? 'skip' : answer);
      onSelectAnswer(skip ? 'skip' : answer);
    } finally { setSaving(false); }
  };
  const button = (title: string, action: () => void, key = title, selected = false) =>
    <Pressable key={key} disabled={saving} accessibilityRole="button" accessibilityState={{ selected, disabled: saving }} onPress={action} style={({ pressed }) => [styles.button, pressed && styles.pressed, selected && styles.selectedButton, saving && styles.disabled]}>
      <Text style={[styles.buttonText, selected && styles.selectedButtonText]}>{selected ? '✓  ' : ''}{title}</Text>
    </Pressable>;
  return <View style={styles.question}>
    <View style={styles.questionHeader}>
      <View style={styles.numberBadge}><Text style={styles.numberText}>{String(number).padStart(2, '0')}</Text></View>
      <Text style={styles.questionTitle}>{flag.flag === 'unknown' ? 'Identify this product' : flag.flag === 'spot_check' ? 'Check this product' : flag.flag.replace(/_/g, ' ')}</Text>
      <View style={[styles.badge, (existing || skipped) && styles.savedBadge]}><Text style={styles.badgeText}>{existing ? 'Saved' : skipped ? 'Skipped' : 'To review'}</Text></View>
    </View>
    {!!flag.action && <Text style={styles.actionLabel}>Action: {flag.action.replace(/_/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase())}</Text>}
    <Text style={styles.text}>{flag.reason}</Text>
    {!!predictionText && <View style={styles.predictionCard}>
      <Text style={styles.sectionLabel}>PREDICTED PRODUCT</Text>
      <Text style={styles.prediction}>{predictionText}</Text>
    </View>}
    {choice === 'mark_missing' && <Region round={round} view={flag.view} onPoint={choice === 'mark_missing'
      ? point => setPoints(previous => [...previous, point]) : undefined} />}
    <Text style={styles.caption}>Review the highlighted product in the photo above.</Text>
    {(existing || skipped) && <Text style={styles.savedStatus}>✓ Saved on device · {existing ? (labels[existing.answer] ?? existing.answer) : 'Skipped'}</Text>}
    <Text style={styles.sectionLabel}>YOUR ANSWER</Text>
    {flag.answers.map(answer => button(labels[answer] ?? answer.replace(/_/g, ' '), () => {
      // Opening a detail picker does not commit the parent answer.
      if (answer === 'not_a_product') {
        setKindPickerOpen(true);
        return;
      }
      if (answer === 'box_wrong') {
        setIssuePickerOpen(true);
        return;
      }
      setChoice(answer);
      onSelectAnswer(answer);
      if (answer === 'scan_barcode') {
        if (onOpenProductMaster) onOpenProductMaster(round, flag);
        else setScannerOpen(true);


      } else if (['pick_candidate', 'mark_missing'].includes(answer)) {
        setChoice(answer);
      } else {
        void save(answer);
      }
    }, answer, (choice || existing?.answer) === answer))}
    {choice === 'pick_candidate' && flag.candidates?.map(item =>
      button(item.sku, () => { void save('pick_candidate', { sku: item.sku }); }, item.sku, existing?.answer === 'pick_candidate' && existing.sku === item.sku))}
    {existing?.answer === 'not_a_product' && !!existing.not_a_product_kind && <Text style={styles.savedStatus}>Selected type: {String(existing.not_a_product_kind).replace(/_/g, ' ')}</Text>}
    <Modal visible={kindPickerOpen} transparent animationType="fade" onRequestClose={() => setKindPickerOpen(false)}>
      <Pressable style={styles.pickerBackdrop} onPress={() => setKindPickerOpen(false)} accessible={false}>
        <Pressable style={styles.pickerCard} onPress={event => event.stopPropagation()} accessible={false}>
        <Text style={[styles.questionTitle, { flex: 0 }]}>What is inside this box?</Text>
        <Text style={styles.caption}>Select one type to complete “Not a product”.</Text>
        {['price_tag', 'poster', 'other'].map(kind =>
          button(kind.replace(/_/g, ' '), () => {
            void save('not_a_product', { not_a_product_kind: kind }).then(() => setKindPickerOpen(false));
          }, kind, existing?.answer === 'not_a_product' && existing.not_a_product_kind === kind))}
      </Pressable>
      </Pressable>
    </Modal>
    {existing?.answer === 'box_wrong' && !!existing.box_issue && <Text style={styles.savedStatus}>Selected issue: {String(existing.box_issue).replace(/_/g, ' ')}</Text>}
    <Modal visible={issuePickerOpen} transparent animationType="fade" onRequestClose={() => setIssuePickerOpen(false)}>
      <Pressable style={styles.pickerBackdrop} onPress={() => setIssuePickerOpen(false)} accessible={false}>
        <Pressable style={styles.pickerCard} onPress={event => event.stopPropagation()} accessible={false}>
        <Text style={[styles.questionTitle, { flex: 0 }]}>What needs correction?</Text>
        <Text style={styles.caption}>Choose the issue with the highlighted box.</Text>
        {[{ value: 'two_products', title: 'Box contains two products' },
          { value: 'partial', title: 'Product is only partially boxed' },
          { value: 'too_big', title: 'Box is too large' }].map(issue =>
          button(issue.title, () => {
            void save('box_wrong', { box_issue: issue.value }).then(() => setIssuePickerOpen(false));
          }, issue.value, existing?.answer === 'box_wrong' && existing.box_issue === issue.value))}
      </Pressable>
      </Pressable>
    </Modal>
    {choice === 'mark_missing' && <>
      <Text style={styles.text}>Tap each missed product · {points.length} points</Text>
      {button('Clear points', () => setPoints([]))}
      {button('Save marked products', () => { void save('mark_missing', { missing_points: points }); }, 'save-points', existing?.answer === 'mark_missing')}
    </>}
    {!!(uploadedGtin || scannedGtin) && <View style={styles.relatedCard}>
      <Text style={styles.savedStatus}>Scanned barcode: {uploadedGtin || scannedGtin}</Text>
      <Text style={styles.caption}>{uploadedGtin ? 'Product uploaded successfully. Barcode answer saved for submission.' : 'Barcode scanned. Confirm your answer before submitting.'}</Text>
    </View>}
    <Modal visible={scannerOpen} animationType="slide" presentationStyle="fullScreen"
      supportedOrientations={['portrait', 'landscape']} onRequestClose={() => setScannerOpen(false)}>
      {scannerOpen && <BarcodeScannerScreen gtinProjectId={round.project_id ? String(round.project_id) : undefined}
        onClose={() => setScannerOpen(false)}
        onScanned={gtin => { setScannedGtin(gtin); setScannerOpen(false); }} />}
    </Modal>
    {button('Skip for now', () => { setChoice('skip'); onSelectAnswer('skip'); void save('', {}, true); }, 'skip', choice === 'skip' || (!choice && skipped))}
  </View>;
}

function LearningReviewContent({ route, navigation, onOpenProductMaster, onAllReviewsComplete }: {
  onAllReviewsComplete?: () => void;
  onOpenProductMaster?: (round: ReviewRound, flag: ReviewFlag) => void;
  route: { params?: { rounds?: ReviewRound[]; allReviewRounds?: ReviewRound[]; sessionIndex?: number; selectedImage?: string; showSessions?: boolean; learningScanResult?: { session_id: string; round: number; flag_id: string; gtin: string; uploaded: boolean; upload_id?: string } } };
  navigation: { goBack(): void; navigate(name: string, params: Record<string, unknown>): void;
    addListener?(event: 'focus', callback: () => void): () => void };
}) {
  const styles = useContext(LearningStyles);
  const insets = useSafeAreaInsets();
  const rounds = route.params?.rounds ?? [];
  const [index, setIndex] = useState(route.params?.sessionIndex ?? 0);
  const selectedImage = route.params?.selectedImage;
  const allReviewRounds = route.params?.allReviewRounds ?? rounds;
  const completionHandled = useRef(false);
  const [selectedFlag, setSelectedFlag] = useState<string>();
  const [selectedAnswer, setSelectedAnswer] = useState<{ flagId: string; answer: string }>();
  const [draft, setDraft] = useState<ReviewDraft>();
  const [message, setMessage] = useState('');
  const saveLock = useRef(false);
  const [sending, setSending] = useState(false);
  const draftRef = useRef<ReviewDraft | undefined>(undefined);
  const showSessions = route.params?.showSessions === true;
  const round = showSessions ? undefined : rounds[index];
  const photoFlags = round?.flags.flags.filter(flag => flag.view.image_name === selectedImage) ?? [];
  const [submittedSkips, setSubmittedSkips] = useState<string[]>([]);
  const completed = (flag: ReviewFlag, value = draft) => submittedSkips.includes(flag.flag_id) || isReviewFlagComplete(value, flag.flag_id);
  const activeFlag = photoFlags.find(flag => flag.flag_id === selectedFlag && !completed(flag)) ?? photoFlags.find(flag => !completed(flag));
  const returnedScan = route.params?.learningScanResult;
  useEffect(() => {
    if (returnedScan?.uploaded && returnedScan.session_id === round?.session_id && returnedScan.round === round?.round) {
      setSelectedFlag(returnedScan.flag_id);
    }
  }, [returnedScan, round]);
  const canSubmit = !!activeFlag && !!draft && (selectedAnswer?.flagId === activeFlag.flag_id || draft.answers.some(answer => answer.flag_id === activeFlag.flag_id) || draft.skipped.some(item => item.flag_id === activeFlag.flag_id));
  useEffect(() => {
    let active = true;
    setSelectedFlag(undefined);
    setSubmittedSkips([]);
    setDraft(undefined);
    draftRef.current = undefined;
    const reload = () => { if (round) loadReviewDraft(round).then(async value => {
      const scan = route.params?.learningScanResult;
      if (scan?.uploaded && scan.session_id === round.session_id && scan.round === round.round && scan.gtin &&
        round.flags.flags.some(flag => flag.flag_id === scan.flag_id && flag.answers.includes('scan_barcode'))) {
        const uploadId = scan.upload_id ?? `${scan.flag_id}:${scan.gtin}`;
        // Apply each upload result once so returning to the screen cannot overwrite a later answer.
        if (!value.applied_barcode_uploads?.includes(uploadId)) {
          value = { ...value, at_store: true, applied_barcode_uploads: [...(value.applied_barcode_uploads ?? []), uploadId], answers: [
            ...value.answers.filter(answer => answer.flag_id !== scan.flag_id),
            { answer_id: reviewUuid(), flag_id: scan.flag_id, answer: 'scan_barcode', gtin: scan.gtin, answered_at: reviewTimestamp() },
          ], skipped: value.skipped.filter(item => item.flag_id !== scan.flag_id) };
          await saveReviewDraft(round, value);
        }
      }
      if (active) { draftRef.current = value; setDraft(value); }
    }).catch(() => { if (active) setMessage('Could not read saved review. Reopen and try again.'); }); };
    reload();
    const unsubscribe = navigation.addListener?.('focus', reload);
    return () => { active = false; unsubscribe?.(); };
  }, [round, navigation, route.params?.learningScanResult]);
  useEffect(() => {
    if (!draft || sending || !onAllReviewsComplete || !allReviewRounds.length || completionHandled.current) return;
    let active = true;
    getIncompleteReviewRounds(allReviewRounds).then(pending => {
      if (active && !pending.length && !completionHandled.current) {
        completionHandled.current = true;
        onAllReviewsComplete();
      }
    }).catch(() => { /* Keep the user in review when completion cannot be confirmed. */ });
    return () => { active = false; };
  }, [draft, sending, allReviewRounds, onAllReviewsComplete]);
  const save = async (flag: ReviewFlag, answer: string, fields?: Record<string, unknown>, skip = false) => {
    if (!round || !draftRef.current || saveLock.current || sending) return;
    saveLock.current = true;
    const current = draftRef.current;
    const next: ReviewDraft = {
      ...current,
      answers: current.answers.filter(item => item.flag_id !== flag.flag_id),
      skipped: current.skipped.filter(item => item.flag_id !== flag.flag_id),
    };
    if (skip) next.skipped.push({ flag_id: flag.flag_id, reason: 'no_time' });
    else {
      const candidate = { ...fields, answer_id: reviewUuid(), flag_id: flag.flag_id, answer, answered_at: reviewTimestamp() };
      const error = validateReviewAnswer(round, candidate);
      if (error) { setMessage(error); Alert.alert('Complete your answer', error); saveLock.current = false; return; }
      next.answers.push(candidate);
    }
    next.acknowledged_skips = next.acknowledged_skips?.filter(id => id !== flag.flag_id);
    try {
      await saveReviewDraft(round, next);
      draftRef.current = next; setDraft(next); setMessage('Answer saved on device.');
    } catch { setMessage('Could not save answer. Please retry.'); Alert.alert('Answer not saved', 'Could not save answer. Please retry.'); }
    finally { saveLock.current = false; }
  };
  if (showSessions) {
    const sessions = Array.from(new Set(rounds.map(item => item.session_id)));
    return <View style={[styles.page, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="Go back" hitSlop={10} onPress={() => navigation.goBack()} style={styles.backButton}><Text style={styles.backText}>‹</Text></Pressable>
        <View style={styles.headerCopy}><Text style={styles.eyebrow}>LEARNING MODULE</Text><Text style={styles.title}>Review sessions</Text></View>
        <View style={styles.sessionBadge}><Text style={styles.sessionText}>{sessions.length}</Text></View>
      </View>
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, 24) }]}>
        <Text style={styles.text}>Select a session to review its photos and products.</Text>
        {sessions.map((sessionId, sessionIndex) => {
          const sessionRounds = rounds.filter(item => item.session_id === sessionId);
          const first = sessionRounds[0]!;
          const count = sessionRounds.reduce((total, item) => total + item.flags.flags.length, 0);
          return <Pressable key={sessionId} accessibilityRole="button" accessibilityLabel={`Open session ${sessionId}`}
            onPress={() => navigation.navigate('Learning module', { rounds: sessionRounds, allReviewRounds })}
            style={({ pressed }) => [styles.question, pressed && styles.pressed]}>
            <View style={styles.questionHeader}><View style={styles.numberBadge}><Text style={styles.numberText}>{sessionIndex + 1}</Text></View>
              <Text style={styles.questionTitle}>Store {first.store_id}</Text><Text style={styles.buttonText}>→</Text></View>
            <Text style={styles.sectionLabel}>SESSION ID</Text>
            <Text selectable style={styles.sessionId}>{sessionId}</Text>
            <Text style={styles.caption}>{sessionRounds.length} round{sessionRounds.length === 1 ? '' : 's'} · {count} product reviews</Text>
          </Pressable>;
        })}
        {!sessions.length && <Text style={styles.text}>No pending review sessions.</Text>}
      </ScrollView>
    </View>;
  }
  return <View style={[styles.page, { paddingTop: insets.top }]}>
    <View style={styles.header}>
      <Pressable accessibilityRole="button" accessibilityLabel="Go back" hitSlop={10} onPress={() => navigation.goBack()} style={styles.backButton}><Text style={styles.backText}>‹</Text></Pressable>
      <View style={styles.headerCopy}><Text style={styles.eyebrow}>SHELF REVIEW</Text><Text style={styles.title}>{selectedImage ? 'Photo review' : 'Learning module'}</Text></View>
      <View style={styles.sessionBadge}><Text style={styles.sessionText}>{index + 1}/{rounds.length || 1}</Text></View>
    </View>
    <ScrollView contentContainerStyle={styles.content}>
      {round && !selectedImage && <View style={styles.progressCard}>
        <Text style={styles.progressEyebrow}>STORE {round.store_id}  ·  ROUND {round.round}</Text>
        <Text style={styles.progressTitle}>A better match starts with you</Text>
        <Text style={styles.progressDescription}>{selectedImage ? 'Review one box at a time. Submit your answer to continue.' : 'Tap a photo to open its questions and answers.'}</Text>
        <View style={styles.progressRow}><Text style={styles.progressCount}>{draft?.answers.length ?? 0} of {round.flags.flags.length} answered</Text><Text style={styles.progressMeta}>{draft?.skipped.length ?? 0} skipped</Text></View>
        <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${round.flags.flags.length ? Math.min(100, (draft?.answers.length ?? 0) / round.flags.flags.length * 100) : 0}%` }]} /></View>
      </View>}
      {round && !draft && <Text style={styles.text}>Loading saved review…</Text>}
      {!!message && <Text accessibilityLiveRegion="polite" style={styles.status}>{message}</Text>}
      {round && draft && Array.from(new Set(round.flags.flags.map(flag => flag.view.image_name)))
        .filter(imageName => !selectedImage || imageName === selectedImage)
        .sort((left, right) => {
          const imageComplete = (name: string) => round.flags.flags
            .filter(flag => flag.view.image_name === name).every(flag => completed(flag, draft));
          return Number(imageComplete(left)) - Number(imageComplete(right));
        }).map(imageName => {
        const flags = round.flags.flags.filter(flag => flag.view.image_name === imageName);
        const boxes = flags.filter(flag => !selectedImage || flag.flag_id === activeFlag?.flag_id).map(flag => ({
          view: flag.view, label: '', flagId: flag.flag_id,
        }));
        const photos = Array.from(new Set(flags.map(flag => flag.view.image_name)));
        return <View key={imageName} style={styles.imageGroup}>
          <Text style={styles.sectionLabel}>{flags.length} PRODUCT REVIEWS · {selectedImage ? activeFlag ? `PRODUCT ${photoFlags.indexOf(activeFlag) + 1} OF ${photoFlags.length}` : 'PHOTO REVIEW COMPLETE' : 'TAP PHOTO TO REVIEW'}</Text>
          {photos.map(photo => {
            const photoBoxes = boxes.filter(box => box.view.image_name === photo);
            const imageFlags = flags.filter(flag => flag.view.image_name === photo);
            const submittedCount = imageFlags.filter(flag => completed(flag, draft)).length;
            const savedCount = imageFlags.filter(flag => draft.answers.some(answer => answer.flag_id === flag.flag_id)).length;
            const photoComplete = submittedCount === imageFlags.length;
            const photoStatus = photoComplete ? 'Done' : submittedCount > 0
              ? `${submittedCount}/${imageFlags.length}`
              : savedCount > 0 ? `${savedCount}/${imageFlags.length} Saved` : '';
            return <View key={photo}>
              <Region round={round} view={flags.find(flag => flag.view.image_name === photo)!.view} boxes={photoBoxes} selectedFlag={activeFlag?.flag_id} onOpen={!selectedImage && !photoComplete ? () => navigation.navigate('Learning photo review', { rounds, allReviewRounds, sessionIndex: index, selectedImage: imageName }) : undefined} />
              {!selectedImage && !!photoStatus && <View pointerEvents="none" style={[styles.completeBadge, !submittedCount && styles.savedImageBadge]}>
                <View style={styles.doneIcon}><Text style={styles.doneCheck}>{submittedCount ? '✓' : '•'}</Text></View>
                <Text accessibilityLabel={photoComplete ? "Done, all image answers submitted" : photoStatus} style={styles.completeBadgeText}>{photoStatus}</Text>
              </View>}
            </View>;
          })}
          {selectedImage && !activeFlag && <Text style={styles.status}>All products in this photo have been reviewed.</Text>}
          {selectedImage && flags.filter(flag => flag.flag_id === activeFlag?.flag_id).map(flag => <Question key={round.session_id + flag.flag_id}
            uploadedGtin={returnedScan?.uploaded && returnedScan.session_id === round.session_id && returnedScan.round === round.round && returnedScan.flag_id === flag.flag_id ? returnedScan.gtin : undefined} onOpenProductMaster={onOpenProductMaster} number={round.flags.flags.indexOf(flag) + 1} round={round} flag={flag} draft={draft}
            onSelectAnswer={answer => setSelectedAnswer({ flagId: flag.flag_id, answer })} onSave={(answer, fields, skip) => save(flag, answer, fields, skip)} />)}
        </View>;
      })}
      {!selectedImage && index + 1 < rounds.length && <Pressable style={styles.button} onPress={() => setIndex(index + 1)}>
        <Text style={styles.buttonText}>Next session →</Text></Pressable>}
      {!round && <Text style={styles.text}>No pending reviews.</Text>}
    </ScrollView>
    {round && selectedImage && <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 12) }]}>
      <Text style={styles.footerHint}>Answers are saved on this device until submitted.</Text>
      <Pressable accessibilityRole="button" disabled={!canSubmit || sending} style={[styles.submitButton, (!canSubmit || sending) && styles.disabled]} onPress={async () => {
        if (saveLock.current || sending || !activeFlag || !canSubmit) return;
        const choice = selectedAnswer?.flagId === activeFlag.flag_id ? selectedAnswer.answer : undefined;
        const savedAnswer = draftRef.current?.answers.find(answer => answer.flag_id === activeFlag.flag_id);
        const savedSkip = draftRef.current?.skipped.some(item => item.flag_id === activeFlag.flag_id);
        if ((choice === 'skip' && !savedSkip) || (choice && choice !== 'skip' && savedAnswer?.answer !== choice) || (!savedAnswer && !savedSkip)) {
          const hint = choice === 'pick_candidate' ? 'Choose a suggested product first.'
            : choice === 'not_a_product' ? 'Select what the box contains first.'
            : choice === 'box_wrong' ? 'Select the box issue first.'
            : choice === 'scan_barcode' ? 'Complete barcode capture and product upload before submitting.'
            : 'Complete this answer before submitting.';
          setMessage(hint);
          Alert.alert('Complete your answer', hint);
          return;
        }
        setSending(true);
        try {
          const currentId = activeFlag.flag_id;
          const wasSkipped = draftRef.current?.skipped.some(item => item.flag_id === currentId);
          const result = await submitReviewDraft(round, currentId);
          const updated = await loadReviewDraft(round);
          draftRef.current = updated; setDraft(updated);
          const confirmed = updated.answers.some(answer => answer.flag_id === currentId && updated.acknowledged?.includes(answer.answer_id));
          const skipConfirmed = wasSkipped && !updated.skipped.some(item => item.flag_id === currentId);
          if (skipConfirmed) setSubmittedSkips(previous => [...previous, currentId]);
          setMessage(confirmed || skipConfirmed ? 'Submitted. Moving to the next product.' : result);
          if (!confirmed && !skipConfirmed) Alert.alert('Answer not submitted', result);
        }
        catch (error) {
          const reason = error instanceof Error ? error.message : 'Could not submit. Your answer remains saved; retry Submit.';
          setMessage(reason); Alert.alert('Submit failed', reason);
        }
        finally { setSending(false); }
      }}><Text style={styles.submitText}>{sending ? 'Submitting…' : activeFlag ? 'Submit & next' : 'Photo review complete'}</Text></Pressable>
    </View>}
  </View>;
}
type LearningTheme = {
  $primary_color?: string; $secondary_color_light?: string; $bg_color?: string;
  $accent_color?: string; $text_color?: string; $text_color_dark?: string;
};
const createLearningStyles = (theme: LearningTheme = {}) => {
  const primary = theme.$primary_color ?? '#1f7dbc';
  const light = theme.$secondary_color_light ?? '#eaf3fa';
  const background = theme.$bg_color ?? '#fff';
  const accent = theme.$accent_color ?? '#fff';
  const text = theme.$text_color ?? '#454545';
  const dark = theme.$text_color_dark ?? '#161616';
  return StyleSheet.create({
  pickerBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 24 },
  pickerCard: { backgroundColor: background, padding: 20, borderRadius: 16, gap: 10 },
  relatedCard: { gap: 8, padding: 12, borderRadius: 12, backgroundColor: light },
  actionLabel: { color: primary, fontFamily: 'Roboto-Regular', fontSize: 13, fontWeight: '600', lineHeight: 20 },
  sessionId: { color: primary, fontFamily: 'Roboto-Regular', fontSize: 13, lineHeight: 20 },
  completeBadge: { position: 'absolute', top: 10, right: 10, zIndex: 2, flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: '#19733d', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 6, borderWidth: 2, borderColor: '#fff', elevation: 3 },
  savedImageBadge: { backgroundColor: primary },
  doneIcon: { width: 24, height: 24, borderRadius: 12, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  doneCheck: { color: '#19733d', fontSize: 17, fontWeight: '700' },
  completeBadgeText: { color: '#fff', fontFamily: 'Roboto-Regular', fontSize: 12, fontWeight: '700' },
  imageGroup: { gap: 12 },
  page: { flex: 1, backgroundColor: light },
  header: { paddingHorizontal: 20, paddingVertical: 16, flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: primary, borderBottomWidth: 1, borderBottomColor: '#e5ebef' },
  headerCopy: { flex: 1 },
  backButton: { width: 42, height: 44, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' },
  backText: { fontFamily: 'Roboto-Regular', fontSize: 34, color: accent, lineHeight: 38 },
  eyebrow: { fontFamily: 'Roboto-Regular', fontSize: 10, letterSpacing: 1.7, fontWeight: '700', color: accent, marginBottom: 3 },
  title: { color: accent, fontFamily: 'Roboto-Regular', fontSize: 21, fontWeight: '700' },
  sessionBadge: { backgroundColor: light, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 },
  sessionText: { color: primary, fontFamily: 'Roboto-Regular', fontSize: 13, fontWeight: '700' },
  text: { color: text, fontFamily: 'Roboto-Regular', fontSize: 14, lineHeight: 21 },
  status: { color: primary, backgroundColor: light, padding: 12, borderRadius: 12, fontFamily: 'Roboto-Regular', fontSize: 13, lineHeight: 19 },
  content: { padding: 16, gap: 16, paddingBottom: 24 },
  progressCard: { padding: 20, backgroundColor: primary, borderRadius: 20, gap: 10 },
  progressEyebrow: { color: accent, fontFamily: 'Roboto-Regular', fontSize: 10, letterSpacing: 1.3, fontWeight: '700' },
  progressTitle: { color: '#fff', fontFamily: 'Roboto-Regular', fontSize: 23, lineHeight: 29, fontWeight: '700' },
  progressDescription: { color: accent, fontFamily: 'Roboto-Regular', fontSize: 13, lineHeight: 20 },
  progressRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8, gap: 8 },
  progressCount: { color: '#fff', fontFamily: 'Roboto-Regular', fontSize: 12, fontWeight: '600' },
  progressMeta: { color: accent, fontFamily: 'Roboto-Regular', fontSize: 12 },
  progressTrack: { height: 6, backgroundColor: 'rgba(255,255,255,0.25)', borderRadius: 3, overflow: 'hidden' },
  progressFill: { height: 6, backgroundColor: accent, borderRadius: 3 },
  question: { gap: 12, padding: 16, backgroundColor: background, borderRadius: 18, borderWidth: 1, borderColor: '#e4ebef' },
  questionHeader: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  numberBadge: { width: 32, height: 32, borderRadius: 10, backgroundColor: light, alignItems: 'center', justifyContent: 'center' },
  numberText: { color: primary, fontFamily: 'Roboto-Regular', fontSize: 12, fontWeight: '700' },
  questionTitle: { flex: 1, color: dark, fontFamily: 'Roboto-Regular', fontSize: 16, fontWeight: '700', textTransform: 'capitalize' },
  badge: { backgroundColor: '#fff3d9', paddingHorizontal: 8, paddingVertical: 5, borderRadius: 7 },
  savedBadge: { backgroundColor: light },
  badgeText: { color: '#425c60', fontFamily: 'Roboto-Regular', fontSize: 10, fontWeight: '600' },
  predictionCard: { padding: 12, gap: 6, backgroundColor: light, borderRadius: 10 },
  prediction: { color: primary, fontFamily: 'Roboto-Regular', fontSize: 13, lineHeight: 20 },
  caption: { color: '#718391', fontFamily: 'Roboto-Regular', fontSize: 12, lineHeight: 18 },
  savedStatus: { color: primary, fontFamily: 'Roboto-Regular', fontSize: 12, lineHeight: 18 },
  sectionLabel: { color: '#7a8c98', fontFamily: 'Roboto-Regular', fontSize: 10, fontWeight: '700', letterSpacing: 1.5, marginTop: 4 },
  button: { minHeight: 48, padding: 13, backgroundColor: light, borderWidth: 1, borderColor: '#dde7ec', borderRadius: 12, justifyContent: 'center' },
  buttonText: { color: primary, fontFamily: 'Roboto-Regular', fontSize: 14, fontWeight: '600', textAlign: 'center' },
  selectedButton: { backgroundColor: primary, borderColor: primary },
  selectedButtonText: { color: '#ffffff', fontWeight: '700' },
  pressed: { backgroundColor: light, borderColor: primary },
  disabled: { opacity: 0.5 },
  footer: { paddingHorizontal: 20, paddingTop: 12, gap: 9, backgroundColor: background, borderTopWidth: 1, borderTopColor: '#e1e9ed' },
  footerHint: { color: '#7a8c98', fontFamily: 'Roboto-Regular', fontSize: 11, textAlign: 'center', lineHeight: 16 },
  submitButton: { backgroundColor: primary, borderRadius: 14, minHeight: 50, padding: 14, alignItems: 'center', justifyContent: 'center' },
  submitText: { color: '#fff', fontFamily: 'Roboto-Regular', fontSize: 15, fontWeight: '700' },
});
};
const LearningStyles = createContext(createLearningStyles());

export function LearningReviewScreen(props: React.ComponentProps<typeof LearningReviewContent> & { theme?: LearningTheme }) {
  const styles = useMemo(() => createLearningStyles(props.theme), [props.theme]);
  return <LearningStyles.Provider value={styles}><LearningReviewContent {...props} /></LearningStyles.Provider>;
}
