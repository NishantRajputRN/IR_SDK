import AsyncStorage from '@react-native-async-storage/async-storage';

const AUTH_STORAGE_KEY = '@ir-sdk/auth-v1';

export type SDKAuthConfig = {
  apiKey: string;
  appUserId: string;
  apiBaseUrl: string;
  dbName?: string;
};

export type SDKAuthSession = {
  accessToken: string;
  refreshToken: string;
  projectId: string;
  appUserId: string;
  expiresAt: number;
  apiBaseUrl: string;
  dbName?: string;
};

type AuthResponse = {
  success: boolean;
  message?: string;
  error?: string;
  data: {
    access_token: string;
    refresh_token: string;
    project_id: string;
    app_user_id: string;
    expires_in: number;
  };
};

let currentSession: SDKAuthSession | undefined;

async function parseAuthResponse(response: Response) {
  const responseText = await response.text();
  let body: AuthResponse;
  try {
    body = JSON.parse(responseText) as AuthResponse;
  } catch {
    const preview = responseText.trim().slice(0, 160);
    throw new Error(
      `SDK authentication returned a non-JSON response (HTTP ${response.status})${preview ? `: ${preview}` : '.'}`
    );
  }
  if (!response.ok || !body.success) {
    throw new Error(
      body.message ||
        body.error ||
        `SDK authentication failed with HTTP ${response.status}.`
    );
  }
  return body;
}

async function storeResponse(response: AuthResponse, apiBaseUrl: string, dbName?: string) {
  const session: SDKAuthSession = {
    accessToken: response.data.access_token,
    refreshToken: response.data.refresh_token,
    projectId: String(response.data.project_id),
    appUserId: String(response.data.app_user_id),
    expiresAt: Date.now() + Number(response.data.expires_in) * 1000,
    apiBaseUrl,
    dbName,
  };
  currentSession = session;
  await AsyncStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
  return session;
}

export async function initializeSDKAuth(config: SDKAuthConfig) {
  const apiKey = String(config.apiKey || '').trim();
  const appUserId = String(config.appUserId || '').trim();
  const apiBaseUrl = String(config.apiBaseUrl || '')
    .trim()
    .replace(/\/$/, '');
  if (!apiKey || !appUserId || !apiBaseUrl) {
    throw new Error('apiKey, appUserId, and apiBaseUrl are required.');
  }

  const response = await fetch(`${apiBaseUrl}/sdk/init`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-Key': apiKey,
      ...(config.dbName ? { 'x-database-name': config.dbName } : {}) },
    body: JSON.stringify({ app_user_id: appUserId }),
  });
  return storeResponse(await parseAuthResponse(response), apiBaseUrl, config.dbName);
}

export async function getSDKAuthSession() {
  if (currentSession) return currentSession;
  const stored = await AsyncStorage.getItem(AUTH_STORAGE_KEY);
  if (!stored) return undefined;
  currentSession = JSON.parse(stored) as SDKAuthSession;
  return currentSession;
}

export async function getSDKAccessToken() {
  const session = await getSDKAuthSession();
  if (!session) throw new Error('IR SDK is not initialized.');
  if (session.expiresAt > Date.now() + 30_000) return session.accessToken;

  const response = await fetch(`${session.apiBaseUrl}/sdk/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json',
      ...(session.dbName ? { 'x-database-name': session.dbName } : {}) },
    body: JSON.stringify({ refresh_token: session.refreshToken }),
  });
  return (
    await storeResponse(await parseAuthResponse(response), session.apiBaseUrl, session.dbName)
  ).accessToken;
}

export async function clearSDKAuth() {
  currentSession = undefined;
  await AsyncStorage.removeItem(AUTH_STORAGE_KEY);
}
