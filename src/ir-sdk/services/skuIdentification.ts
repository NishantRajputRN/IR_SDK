import { sdkFetch } from './sdkFetch';
const SKU_COUNT_REPORT_URL =
  'https://shelfassure.parinaam.in/result/v1/getskuNameCountReport';

export type SkuCountItem = {
  sku_name: string;
  product_id: string;
  count: number;
};

export type SkuCountReport = {
  success: boolean;
  total_skus?: number;
  status?: string;
  data: SkuCountItem[];
};

export type SkuIdentificationOptions = {
  maxAttempts?: number;
  intervalMs?: number;
  /** The capture session shelf type. Only `shelf` runs identification. */
  shelfType?: string;
};

const wait = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

async function fetchSkuCountReport(
  sessionId: string,
  attempt: number
): Promise<SkuCountReport> {
  console.info('[IR SDK][SKU Identification] API request', {
    attempt,
    url: SKU_COUNT_REPORT_URL,
    session_id: sessionId,
  });
  const response = await sdkFetch(SKU_COUNT_REPORT_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `session_id=${encodeURIComponent(sessionId)}`,
  });
  const responseText = await response.text();
  console.info('[IR SDK][SKU Identification] API HTTP response', {
    attempt,
    session_id: sessionId,
    httpStatus: response.status,
    ok: response.ok,
    body: responseText,
  });
  let payload: SkuCountReport & { message?: string; error?: string };
  try {
    payload = responseText
      ? JSON.parse(responseText)
      : { success: false, data: [] };
  } catch {
    const preview = responseText.trim().slice(0, 160);
    throw new Error(
      `SKU count API returned a non-JSON response (HTTP ${response.status})${preview ? `: ${preview}` : '.'}`
    );
  }
  if (!response.ok || payload.success === false) {
    throw new Error(
      payload.message ||
        payload.error ||
        `SKU count request failed with HTTP ${response.status}.`
    );
  }
  return {
    ...payload,
    data: Array.isArray(payload.data) ? payload.data : [],
  };
}

export async function identifySkus(
  sessionId: string,
  options: SkuIdentificationOptions = {}
): Promise<SkuCountReport> {
  if (String(options.shelfType || '').trim().toLowerCase() !== 'shelf') {
    console.info('[IR SDK][SKU Identification] API skipped', {
      session_id: String(sessionId || '').trim(),
      shelfType: options.shelfType || '',
      reason: 'shelf_type is not shelf',
    });
    return { success: true, status: 'skipped', data: [] };
  }
  const normalizedSessionId = String(sessionId || '').trim();
  if (!normalizedSessionId) {
    throw new Error('A session ID is required for SKU identification.');
  }

  const maxAttempts = Math.max(1, Math.trunc(options.maxAttempts ?? 5));
  const intervalMs = Math.max(0, Math.trunc(options.intervalMs ?? 30000));
  let lastReport: SkuCountReport = { success: false, data: [] };
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (intervalMs > 0) await wait(intervalMs);
    try {
      lastReport = await fetchSkuCountReport(normalizedSessionId, attempt);
      const completed =
        String(lastReport.status || '').toLowerCase() === 'completed';
      console.info('[IR SDK][SKU Identification] Poll result', {
        attempt,
        session_id: normalizedSessionId,
        status: lastReport.status || '',
        skuCount: lastReport.data.length,
        completed,
      });
      if (completed && lastReport.data.length > 0) {
        console.info('[IR SDK][SKU Identification] Polling completed', {
          attempt,
          session_id: normalizedSessionId,
          data: lastReport.data,
        });
        return lastReport;
      }
    } catch (error) {
      lastError = error;
      console.warn('[IR SDK][SKU Identification] Poll attempt failed', {
        attempt,
        session_id: normalizedSessionId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  console.warn('[IR SDK][SKU Identification] Polling stopped', {
    session_id: normalizedSessionId,
    maxAttempts,
    status: lastReport.status || '',
    skuCount: lastReport.data.length,
  });
  if (lastError && !lastReport.status) throw lastError;
  return lastReport;
}
