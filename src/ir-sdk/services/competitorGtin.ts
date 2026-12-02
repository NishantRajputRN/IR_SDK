import { sdkFetch } from './sdkFetch';
import AsyncStorage from '@react-native-async-storage/async-storage';

const COMPETITOR_GTIN_CACHE_KEY = '@ir-sdk/competitor-gtin-list-v1';
export const DEFAULT_COMPETITOR_GTIN_LIST_URL =
  'https://shelfassure.parinaam.in/annotationapi/v1/getGtinList';

type GtinListResponse = {
  success?: boolean;
  total?: number;
  data?: unknown;
};

export type CompetitorGtinList = {
  total: number;
  data: string[];
};

export type CompetitorGtinCheckResult = {
  exists: boolean;
  source: 'network' | 'cache' | 'unavailable';
};

function normalizeGtin(value: unknown) {
  return String(value ?? '').trim();
}

function parseGtinList(payload: GtinListResponse): string[] {
  if (!payload.success || !Array.isArray(payload.data)) {
    throw new Error('GTIN list API returned an invalid response.');
  }
  return payload.data.map(normalizeGtin).filter(Boolean);
}

async function readCachedGtinList(
  projectId: string
): Promise<string[] | undefined> {
  try {
    const stored = await AsyncStorage.getItem(
      `${COMPETITOR_GTIN_CACHE_KEY}:${projectId}`
    );
    const legacyStored =
      stored ||
      (projectId === '10001'
        ? await AsyncStorage.getItem(COMPETITOR_GTIN_CACHE_KEY)
        : null);
    if (!legacyStored) return undefined;
    const parsed = JSON.parse(legacyStored) as unknown;
    if (!Array.isArray(parsed)) return undefined;
    return parsed.map(normalizeGtin).filter(Boolean);
  } catch {
    return undefined;
  }
}

/** Downloads and persists the GTIN master used by offline competitor scans. */
export async function downloadCompetitorGtinList(
  requestUrl = DEFAULT_COMPETITOR_GTIN_LIST_URL,
  projectId = '10001'
): Promise<CompetitorGtinList> {
  console.log('[IR SDK][Competitor GTIN] Download request', {
    url: requestUrl,
    method: 'POST',
    projectId,
  });
  const response = await sdkFetch(requestUrl, {
    method: 'POST',
    headers: {
      'Accept': 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: `project_id=${encodeURIComponent(projectId)}`,
  });
  const body = await response.text();
  console.log('[IR SDK][Competitor GTIN] Download response', {
    url: requestUrl,
    httpStatus: response.status,
    ok: response.ok,
    body,
  });
  if (!response.ok) {
    throw new Error(`GTIN list request failed with HTTP ${response.status}.`);
  }
  let payload: GtinListResponse;
  try {
    payload = JSON.parse(body) as GtinListResponse;
  } catch {
    throw new Error('GTIN list API returned invalid JSON.');
  }
  const list = parseGtinList(payload);
  await AsyncStorage.setItem(
    `${COMPETITOR_GTIN_CACHE_KEY}:${projectId}`,
    JSON.stringify(list)
  );
  return { total: list.length, data: list };
}

export async function checkCompetitorGtinExists(
  gtin: string,
  requestUrl = DEFAULT_COMPETITOR_GTIN_LIST_URL,
  projectId = '10001'
): Promise<CompetitorGtinCheckResult> {
  const normalizedGtin = normalizeGtin(gtin);
  if (!normalizedGtin) {
    throw new Error('Scan a valid product barcode.');
  }

  try {
    const { data } = await downloadCompetitorGtinList(requestUrl, projectId);
    return { exists: data.includes(normalizedGtin), source: 'network' };
  } catch (error) {
    const cachedList = await readCachedGtinList(projectId);
    if (cachedList) {
      console.warn('[IR SDK][Competitor GTIN] Using cached GTIN list', {
        gtin: normalizedGtin,
        error: error instanceof Error ? error.message : String(error),
      });
      return { exists: cachedList.includes(normalizedGtin), source: 'cache' };
    }
    console.warn(
      '[IR SDK][Competitor GTIN] Validation unavailable; continuing offline',
      {
        gtin: normalizedGtin,
        error: error instanceof Error ? error.message : String(error),
      }
    );
    return { exists: false, source: 'unavailable' };
  }
}
