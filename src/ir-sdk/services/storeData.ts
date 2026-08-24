const DEFAULT_STORE_DATA_URL = 'http://localhost:3000/api/store-data';

export type StoreDataPayload = {
  MID: string | number;
  Keys: string;
  UserId: string;
  JsonData: Record<string, unknown>[];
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
  if (!Array.isArray(payload.JsonData)) {
    throw new Error('JsonData must be an array.');
  }

  const response = await fetch(options.url || DEFAULT_STORE_DATA_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      MID: payload.MID,
      Keys: String(payload.Keys),
      UserId: String(payload.UserId),
      JsonData: payload.JsonData,
    }),
  });

  const responseText = await response.text();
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
