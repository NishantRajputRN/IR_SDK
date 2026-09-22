import AsyncStorage from '@react-native-async-storage/async-storage';

const DEFAULT_SKU_API_BASE_URL = 'https://shelfassure.parinaam.in/api/v1';
const SKU_CACHE_KEY = '@ir-sdk/sku-catalog-v1';
const SHELFASSURE_USER_ID = '2';
const SHELFASSURE_PROJECT_CODE = 'emami';

export type SkuCatalogItem = {
  sku_id: string | number;
  sku_name: string;
  category_id: string | number;
  category_name?: string;
  subcategory_id: string | number;
  subcategory_name?: string;
  brand_id: string | number;
  brand_name?: string;
  images?: unknown[];
  [key: string]: unknown;
};

export type SkuApiOptions = {
  authorizationToken?: string;
  apiBaseUrl?: string;
};

export type RegisterSkuImage = {
  uri: string;
  name?: string;
  type?: string;
};

export type RegisterSkuPayload = {
  sku_id: string | number;
  skus_name: string;
  brand_id: string | number;
  category_id: string | number;
  subcategory_id: string | number;
  images: RegisterSkuImage[];
};

const normalizeBaseUrl = (value?: string) =>
  String(value || DEFAULT_SKU_API_BASE_URL)
    .trim()
    .replace(/\/$/, '');

const authHeaders = (authorizationToken?: string) => {
  const token = String(authorizationToken || '')
    .replace(/^Bearer\s+/i, '')
    .trim();
  if (!token) throw new Error('ShelfAssure authorization token is required.');
  return { Authorization: `Bearer ${token}` };
};

async function getShelfAssureToken(apiBaseUrl?: string) {
  const response = await fetch(
    `${normalizeBaseUrl(apiBaseUrl)}/selectProjectAndGetToken`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Accept': 'application/json',
      },
      body: `user_id=${encodeURIComponent(SHELFASSURE_USER_ID)}&project_code=${encodeURIComponent(SHELFASSURE_PROJECT_CODE)}`,
    }
  );
  const responseBody = (await parseResponse(
    response,
    'ShelfAssure authorization'
  )) as { token?: string };
  const token = String(responseBody.token || '').trim();
  if (!token) {
    throw new Error('ShelfAssure authorization did not return a token.');
  }
  return token;
}

async function parseResponse(response: Response, operation: string) {
  const responseText = await response.text();
  let responseBody: unknown = null;
  if (responseText) {
    try {
      responseBody = JSON.parse(responseText);
    } catch {
      responseBody = responseText;
    }
  }
  const success =
    responseBody &&
    typeof responseBody === 'object' &&
    'success' in responseBody
      ? Boolean((responseBody as { success?: boolean }).success)
      : response.ok;
  if (!response.ok || !success) {
    const message =
      responseBody &&
      typeof responseBody === 'object' &&
      'message' in responseBody
        ? String((responseBody as { message?: string }).message || '')
        : '';
    throw new Error(
      message || `${operation} failed with HTTP ${response.status}.`
    );
  }
  return responseBody;
}

export async function getCachedSkus(): Promise<SkuCatalogItem[]> {
  const stored = await AsyncStorage.getItem(SKU_CACHE_KEY);
  if (!stored) return [];
  try {
    const parsed = JSON.parse(stored) as SkuCatalogItem[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Fetches the ShelfAssure SKU master and keeps the last valid list offline. */
export async function getAllSkus(
  options: SkuApiOptions = {}
): Promise<SkuCatalogItem[]> {
  try {
    const authorizationToken =
      options.authorizationToken ||
      (await getShelfAssureToken(options.apiBaseUrl));
    const response = await fetch(
      `${normalizeBaseUrl(options.apiBaseUrl)}/getAllSkus`,
      {
        method: 'POST',
        headers: authHeaders(authorizationToken),
      }
    );
    const responseBody = (await parseResponse(response, 'Loading SKUs')) as {
      data?: SkuCatalogItem[];
    };

    console.log('getAllSkus responseBody:', `${normalizeBaseUrl(options.apiBaseUrl)}/getAllSkus`, responseBody, authHeaders(authorizationToken));
    if (!Array.isArray(responseBody.data)) {
      throw new Error('getAllSkus returned an invalid SKU list.');
    }
    await AsyncStorage.setItem(
      SKU_CACHE_KEY,
      JSON.stringify(responseBody.data)
    );
    return responseBody.data;
  } catch (error) {
    const cached = await getCachedSkus();
    if (cached.length > 0) return cached;
    throw error;
  }
}

/** Registers captured training images against an existing ShelfAssure SKU. */
export async function registerSku(
  payload: RegisterSkuPayload,
  options: SkuApiOptions = {}
): Promise<unknown> {
  if (!String(payload.skus_name || '').trim()) {
    throw new Error('skus_name is required.');
  }
  if (
    !String(payload.sku_id ?? '').trim() ||
    !String(payload.brand_id ?? '').trim() ||
    !String(payload.category_id ?? '').trim() ||
    !String(payload.subcategory_id ?? '').trim()
  ) {
    throw new Error(
      'sku_id, brand_id, category_id, and subcategory_id are required.'
    );
  }
  if (!Array.isArray(payload.images) || payload.images.length === 0) {
    throw new Error('At least one SKU training image is required.');
  }

  const formData = new FormData();
  formData.append('sku_id', String(payload.sku_id));
  formData.append('skus_name', String(payload.skus_name));
  formData.append('brand_id', String(payload.brand_id));
  formData.append('category_id', String(payload.category_id));
  formData.append('subcategory_id', String(payload.subcategory_id));
  payload.images.forEach((image, index) => {
    formData.append('images', {
      uri: image.uri,
      name: image.name || `sku-training-${index + 1}.jpg`,
      type: image.type || 'image/jpeg',
    } as never);
  });

  const authorizationToken =
    options.authorizationToken ||
    (await getShelfAssureToken(options.apiBaseUrl));

  const response = await fetch(
    `${normalizeBaseUrl(options.apiBaseUrl)}/registerSku`,
    {
      method: 'POST',
      headers: authHeaders(authorizationToken),
      body: formData,
    }
  );
  return parseResponse(response, 'Registering SKU');
}
