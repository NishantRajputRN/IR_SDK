import { sdkFetch } from './sdkFetch';
import { getSDKAccessToken, getSDKAuthSession } from './auth';

export type StoreDataPayload = {
  MID: string | number;
  Keys: string;
  UserId: string;
  JsonData: Record<string, unknown> | Record<string, unknown>[];
  sessionId?: string;
};

export type SaveStoreDataOptions = {
  url?: string;
};

/** Sends the host screen's completed KPI data to the IR service. */
export async function saveStoreData(
  payload: StoreDataPayload,
  options: SaveStoreDataOptions = {}
): Promise<unknown> {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Store data payload is required.');
  }
  if (!String(payload.MID ?? '').trim()) {
    throw new Error('MID is required to save store data.');
  }
  if (!String(payload.Keys ?? '').trim()) {
    throw new Error('Keys is required to save store data.');
  }
  if (!String(payload.UserId ?? '').trim()) {
    throw new Error('UserId is required to save store data.');
  }
  // if (!Array.isArray(payload.JsonData)) {
  //   throw new Error('JsonData must be an array.');
  // }

  const accessToken = await getSDKAccessToken();
  const authSession = await getSDKAuthSession();
  if (!authSession) throw new Error('IR SDK is not initialized.');
  const requestUrl = options.url || `${authSession.apiBaseUrl}/store-data`;
  if (!requestUrl.startsWith(`${authSession.apiBaseUrl}/`)) {
    throw new Error('Store data URL must use the configured IR API base URL.');
  }
  const requestBody = {
    MID: payload.MID,
    Keys: String(payload.Keys),
    UserId: String(payload.UserId),
    JsonData: payload.JsonData,
    ...(String(payload.sessionId || '').trim()
      ? { sessionId: String(payload.sessionId).trim() }
      : {}),
  };

  console.info('[IR SDK][Store Data] API request', {
    url: requestUrl,
    method: 'POST',
    MID: requestBody.MID,
    Keys: requestBody.Keys,
    UserId: requestBody.UserId,
    jsonDataCount: Array.isArray(requestBody.JsonData)
      ? requestBody.JsonData.length
      : Object.keys(requestBody.JsonData).length,
    sessionId: requestBody.sessionId || '',
    body: requestBody,
  });

  let response: Response;
  try {
    response = await sdkFetch(requestUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(requestBody),
    });
  } catch (error) {
    console.error('[IR SDK][Store Data] API network error', {
      url: requestUrl,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }

  const responseText = await response.text();
  console.info('[IR SDK][Store Data] API HTTP response', {
    url: requestUrl,
    httpStatus: response.status,
    ok: response.ok,
    body: responseText,
  });
  let responseBody: unknown = null;
  if (responseText) {
    try {
      responseBody = JSON.parse(responseText);
    } catch {
      responseBody = responseText;
    }
  }

  if (!response.ok) {
    const detail =
      typeof responseBody === 'string'
        ? responseBody
        : responseBody
          ? `: ${JSON.stringify(responseBody)}`
          : '';
    throw new Error(
      `Store data request failed with HTTP ${response.status}${detail}`
    );
  }

  return responseBody;
}
