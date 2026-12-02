import { getSDKAuthSession } from './auth';

/** Apply tenant routing only to the SDK API hosts, never signed storage URLs. */
export async function sdkFetch(url: string, options: RequestInit = {}): Promise<Response> {
  if (!/^https?:\/\/(shelfassure\.parinaam\.in|shelfassure\.api\.parinaam\.in)(?:\/|$)/i.test(url)) {
    return fetch(url, options);
  }
  const dbName = (await getSDKAuthSession())?.dbName?.trim();
  if (!dbName) return fetch(url, options);
  const headers = new Headers(options.headers);
  headers.set('x-database-name', dbName);
  let body = options.body;
  const acceptsDatabaseBody = /^https?:\/\/shelfassure\.parinaam\.in\/bpi\/v1\//i.test(url);
  if (acceptsDatabaseBody && typeof body === 'string' && headers.get('Content-Type')?.includes('application/json')) {
    const payload = JSON.parse(body);
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      body = JSON.stringify({ ...payload, dbName });
    }
  } else if (acceptsDatabaseBody && body instanceof FormData) {
    body.append('dbName', dbName);
  }
  return fetch(url, { ...options, headers, body });
}
