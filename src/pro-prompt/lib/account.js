// Account details for the panel: where the key comes from, and what the balance
// is when the provider still exposes it.
//
// SiliconFlow retired `GET /v1/user/info` (410 Gone on both the CN and the
// international host on 2026-08-14), so this module reports the retirement
// instead of inventing a number: the panel then links to the console. The probe
// stays because an account or a region that still serves the endpoint gets the
// balance for free.

export const SITE_URL = 'https://www.siliconflow.cn';
export const CONSOLE_URL = 'https://cloud.siliconflow.cn';
// The console is the only place a balance is shown now that the API is gone.
export const DOCS_URL = 'https://docs.siliconflow.com';

const MAX_BODY_BYTES = 32 * 1024;

/** @typedef {{available: boolean, reason?: string, total?: string, charge?: string, gift?: string, status?: string}} AccountBalance */

function parseBalance(payload) {
  const data = payload !== null && typeof payload === 'object' && payload.data !== null && typeof payload.data === 'object'
    ? payload.data
    : null;
  if (data === null) return null;
  const read = (value) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined);
  const total = read(data.totalBalance);
  const charge = read(data.chargeBalance);
  const gift = read(data.balance);
  if (total === undefined && charge === undefined && gift === undefined) return null;
  return {
    available: true,
    ...(total === undefined ? {} : { total }),
    ...(charge === undefined ? {} : { charge }),
    ...(gift === undefined ? {} : { gift }),
    ...(typeof data.status === 'string' ? { status: data.status } : {}),
  };
}

/**
 * One balance probe against the configured API host.
 * @param {{apiBase: string, key: string, fetchImpl?: Function, timeoutMs?: number}} input
 * @returns {Promise<AccountBalance>} `available:false` with a reason when the provider says no
 */
export async function fetchBalance(input) {
  const base = typeof input?.apiBase === 'string' ? input.apiBase.replace(/\/+$/, '') : '';
  const key = typeof input?.key === 'string' ? input.key.trim() : '';
  if (base === '' || key === '') return { available: false, reason: 'no-key' };
  const fetchImpl = typeof input.fetchImpl === 'function' ? input.fetchImpl : globalThis.fetch;
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller !== null && typeof setTimeout === 'function'
    ? setTimeout(() => controller.abort(), input.timeoutMs ?? 8000)
    : null;
  try {
    const response = await fetchImpl(base + '/user/info', {
      method: 'GET',
      headers: { authorization: 'Bearer ' + key, accept: 'application/json' },
      signal: controller === null ? undefined : controller.signal,
    });
    const text = await response.text();
    if (text.length > MAX_BODY_BYTES) return { available: false, reason: 'invalid-response' };
    if (response.status === 410 || response.status === 404) return { available: false, reason: 'retired' };
    if (response.status === 401 || response.status === 403) return { available: false, reason: 'unauthorized' };
    if (response.status !== 200) return { available: false, reason: 'upstream-' + String(response.status) };
    let payload = null;
    try {
      payload = JSON.parse(text);
    } catch {
      return { available: false, reason: 'invalid-response' };
    }
    return parseBalance(payload) ?? { available: false, reason: 'invalid-response' };
  } catch (error) {
    const aborted = error !== null && typeof error === 'object' && error.name === 'AbortError';
    return { available: false, reason: aborted ? 'timeout' : 'network' };
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

/** Links and balance for the panel. */
export async function fetchAccount(input) {
  const balance = await fetchBalance(input);
  return {
    site: SITE_URL,
    console: CONSOLE_URL,
    docs: DOCS_URL,
    balance,
  };
}

