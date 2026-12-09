import { sdkFetch } from './sdkFetch';
import AsyncStorage from '@react-native-async-storage/async-storage';
import QuickCrypto from 'react-native-quick-crypto';

export const LEARNING_API_BASE = 'http://shelfassure.api.parinaam.in';
export type ReviewView = { image_name: string; bbox: number[]; image_index?: number };
export type ReviewFlag = {
  flag_id: string; flag: string; action?: string; reason?: string; answers: string[]; view: ReviewView;
  candidates?: Array<{ sku: string }>;
  prediction?: Record<string, unknown>;
  same_product_facings?: Array<{ facing_id: string; view: ReviewView }>;
};
export type ReviewRound = {
  session_id: string; round: number; user_id: string; store_id: string | number; project_id?: string | number;
  flags: { flags: ReviewFlag[]; images: Array<{ image_name: string; bucket?: string; image_url?: string; width: number; height: number }> };
};
export type ReviewAnswer = {
  answer_id: string; flag_id: string; answer: string; answered_at: string;
  [key: string]: unknown;
};
export type ReviewDraft = {
  review_session_id: string; session_id: string; round: number; user_id: string;
  store_id: string | number; at_store: boolean; answers: ReviewAnswer[];
  acknowledged?: string[];
  acknowledged_skips?: string[];
  applied_barcode_uploads?: string[];
  skipped: Array<{ flag_id: string; reason: string }>;
};
const key = (user: string) => '@ir-sdk/learning-v1/' + encodeURIComponent(user);
const draftKey = (round: ReviewRound) => key(round.user_id) + '/' + round.session_id + '/' + round.round;

export function reviewUuid() {
  const bytes = QuickCrypto.randomBytes(16);
  bytes[6] = (bytes[6]! & 15) | 64;
  bytes[8] = (bytes[8]! & 63) | 128;
  const hex = Array.from(bytes as Uint8Array, b => b.toString(16).padStart(2, '0')).join('');
  return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
}
export function reviewTimestamp() {
  const date = new Date();
  const offset = -date.getTimezoneOffset();
  const pad = (n: number) => String(n).padStart(2, '0');
  return new Date(date.getTime() + offset * 60000).toISOString().slice(0, -1) +
    (offset >= 0 ? '+' : '-') + pad(Math.floor(Math.abs(offset) / 60)) + ':' + pad(Math.abs(offset) % 60);
}

export async function loadReviewDraft(round: ReviewRound): Promise<ReviewDraft> {
  const saved = await AsyncStorage.getItem(draftKey(round));
  return saved ? JSON.parse(saved) : {
    review_session_id: reviewUuid(), session_id: round.session_id, round: round.round,
    user_id: round.user_id, store_id: round.store_id, at_store: false, answers: [], skipped: [],
  };
}
export async function saveReviewDraft(round: ReviewRound, draft: ReviewDraft) {
  await AsyncStorage.setItem(draftKey(round), JSON.stringify(draft));
}
/** Shared completion rule for photo progression and image badges. */
export function isReviewFlagComplete(draft: ReviewDraft | undefined, flagId: string): boolean {
  return !!draft && (!!draft.acknowledged_skips?.includes(flagId) || draft.answers.some(answer =>
    answer.flag_id === flagId && draft.acknowledged?.includes(answer.answer_id)));
}

/** Counts only questions still awaiting a confirmed server answer/skip. */
export async function getPendingReviewCounts(rounds: ReviewRound[]) {
  const drafts = await Promise.all(rounds.map(round => loadReviewDraft(round)));
  const sessions = new Set<string>();
  let questionCount = 0;
  rounds.forEach((round, index) => {
    const pending = round.flags.flags.filter(flag =>
      !isReviewFlagComplete(drafts[index], flag.flag_id)).length;
    if (pending) sessions.add(round.session_id);
    questionCount += pending;
  });
  return { reviewCount: sessions.size, questionCount };
}

export async function getIncompleteReviewRounds(rounds: ReviewRound[]): Promise<ReviewRound[]> {
  const drafts = await Promise.all(rounds.map(round => loadReviewDraft(round)));
  return rounds.filter((round, index) => !round.flags.flags.length ||
    !round.flags.flags.every(flag => isReviewFlagComplete(drafts[index], flag.flag_id)));
}

/** Validate the documented per-answer requirements before sending a review. */
export function validateReviewAnswer(round: ReviewRound, answer: ReviewAnswer): string | undefined {
  const flag = round.flags.flags.find(item => item.flag_id === answer.flag_id);
  if (!flag || !flag.answers.includes(answer.answer)) return 'This answer is not allowed for this product.';
  if (answer.answer === 'scan_barcode' && (typeof answer.gtin !== 'string' || !answer.gtin.trim())) return 'Scan a product barcode first.';
  if (answer.answer === 'pick_candidate' && !flag.candidates?.some(item => item.sku === answer.sku)) return 'Choose a suggested product first.';
  if (answer.answer === 'not_a_product' && !['price_tag', 'poster', 'other'].includes(String(answer.not_a_product_kind))) return 'Select what the box contains first.';
  if (answer.answer === 'box_wrong' && !['two_products', 'partial', 'too_big'].includes(String(answer.box_issue))) return 'Select the box issue first.';
  if (answer.answer === 'mark_missing' && (!Array.isArray(answer.missing_points) || !answer.missing_points.length ||
    !answer.missing_points.every(point => Array.isArray(point) && point.length === 2 && point.every(value => typeof value === 'number' && Number.isFinite(value))))) return 'Tap the missed products in the photo first.';
  return undefined;
}

const submissions = new Map<string, Promise<string>>();
export async function submitReviewDraft(round: ReviewRound, flagId?: string): Promise<string> {
  const id = draftKey(round);
  if (submissions.has(id)) return submissions.get(id)!;
  const operation = (async () => {
    const draft = await loadReviewDraft(round);
    const pendingAnswers = draft.answers.filter(answer => (!flagId || answer.flag_id === flagId) && !draft.acknowledged?.includes(answer.answer_id));
    const pendingSkips = draft.skipped.filter(item => !flagId || item.flag_id === flagId);
    if (!pendingAnswers.length && !pendingSkips.length) return 'No saved answers to send.';
    for (const answer of pendingAnswers) {
      const error = validateReviewAnswer(round, answer);
      if (error) throw new Error(error);
    }
    // Keep local acknowledgement metadata off the documented request body.
    const payload = {
      review_session_id: draft.review_session_id, session_id: draft.session_id, round: draft.round,
      user_id: draft.user_id, store_id: draft.store_id, at_store: draft.at_store,
      answers: pendingAnswers, skipped: pendingSkips,
    };
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await sdkFetch('https://shelfassure.parinaam.in/bpi/v1/submitReviewAnswers', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload), signal: controller.signal,
      });
      const result = await response.json();
      if (!response.ok) {
        const detail = typeof result.detail === 'string' ? result.detail
          : Array.isArray(result.detail) ? result.detail.map((item: { msg?: string }) => item.msg ?? 'Invalid answer').join('; ')
          : 'Review upload failed (' + response.status + ')';
        throw new Error(detail);
      }
      if (!Array.isArray(result.accepted) || !Array.isArray(result.duplicates)) {
        throw new Error('Unexpected review acknowledgement. Answers remain saved.');
      }
      if ((result.session_id && result.session_id !== round.session_id) || (result.round && result.round !== round.round)) {
        throw new Error('Review acknowledgement does not match this round.');
      }
      const sentIds = new Set(pendingAnswers.map(answer => answer.answer_id));
      const confirmed = new Set([...result.accepted, ...result.duplicates].filter(id => sentIds.has(id)));
      // Re-read so edits made while a request was in flight remain on disk.
      const current = await loadReviewDraft(round);
      current.acknowledged = [...new Set([...(current.acknowledged ?? []), ...confirmed])] as string[];
      const sentSkips = new Set(pendingSkips.map(item => item.flag_id));
      const skipped = new Set<string>((Array.isArray(result.skipped) ? result.skipped : []).filter((id: string) => sentSkips.has(id)));
      current.acknowledged_skips = [...new Set([...(current.acknowledged_skips ?? []), ...skipped])];
      current.skipped = current.skipped.filter(item => !skipped.has(item.flag_id));
      await saveReviewDraft(round, current);
      return Array.isArray(result.rejected) && result.rejected.length
        ? result.rejected.map((item: { reason?: string }) => item.reason ?? 'Answer rejected. Please review and retry.').join('\n')
        : 'Answers uploaded. ' + (result.round_status ?? '');
    } finally {
      clearTimeout(timeout);
    }
  })();
  submissions.set(id, operation);
  try { return await operation; } finally { submissions.delete(id); }
}

export async function downloadReviewRounds(storeId: string, signal?: AbortSignal): Promise<ReviewRound[]> {
  const store = String(storeId ?? '').trim();
  if (!store) throw new Error('Store ID is required to load reviews');
  // Store-scoped cache must never fall back to another store's/user's rounds.
  const cacheKey = '@ir-sdk/learning-store-v1/' + encodeURIComponent(store);
  const cache = await AsyncStorage.getItem(cacheKey);
  try {
    const response = await sdkFetch('https://shelfassure.parinaam.in/bpi/v1/getReviewRounds?status=pending&store_id=' +
      encodeURIComponent(store), { method: 'POST', signal });
    if (!response.ok) throw new Error('Review download failed (' + response.status + ')');
    const body = await response.json();
    console.info('[IR SDK][Learning] Pending rounds response', JSON.stringify({ store_id: store, data: body }));
    if (!Array.isArray(body)) throw new Error('Unexpected review rounds response');
    const rounds: ReviewRound[] = body.filter(item => String(item?.store_id) === store &&
      typeof item.session_id === 'string' && Number.isInteger(item.round) &&
      Array.isArray(item.flags?.flags) && Array.isArray(item.flags?.images));
    for (const round of rounds) {
      if (signal?.aborted) throw new Error('Review download cancelled');
      await submitReviewDraft(round).catch(() => undefined);
    }
    if (signal?.aborted) throw new Error('Review download cancelled');
    await AsyncStorage.setItem(cacheKey, JSON.stringify(rounds));
    return getIncompleteReviewRounds(rounds);
  } catch (error) {
    if (signal?.aborted) throw error;
    if (cache) return getIncompleteReviewRounds(JSON.parse(cache));
    throw error;
  }
}
