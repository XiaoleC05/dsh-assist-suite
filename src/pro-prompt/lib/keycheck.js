// pro-prompt — key verification probe.
//
// Saving a key is only useful if the key works, so the save route asks
// SiliconFlow first. The probe calls the authenticated model list: the cheapest
// endpoint that still distinguishes a rejected key from a network problem. No
// returned message ever contains the key.

export const PROBE_TIMEOUT_MS = 12000;
const FALLBACK_MODELS_URL = 'https://api.siliconflow.cn/v1/models';

/**
 * Derive the model-list endpoint from the configured chat endpoint.
 * `https://api.siliconflow.cn/v1/chat/completions` -> `.../v1/models`
 * @param {string} apiBase - configured chat completion URL
 * @returns {string} an https URL for the model list
 */
export function modelsUrlFor(apiBase) {
  try {
    const url = new URL(String(apiBase));
    if (url.protocol !== 'https:') return FALLBACK_MODELS_URL;
    let endpoint = url.pathname.replace(/\/+$/, '');
    endpoint = endpoint.replace(/\/(chat\/completions|completions|responses|embeddings|messages)$/i, '');
    if (endpoint === '') endpoint = '/v1';
    return url.origin + endpoint + '/models';
  } catch {
    return FALLBACK_MODELS_URL;
  }
}

/**
 * Probe one key against the provider.
 * @param {object} options
 * @param {string} options.apiKey - candidate key
 * @param {string} [options.apiBase] - chat endpoint used to derive the probe URL
 * @param {Function} [options.fetchImpl] - fetch seam
 * @param {number} [options.timeoutMs]
 * @returns {Promise<{verified: true|false|null, message: string}>}
 *   `true` accepted, `false` rejected, `null` could not be decided.
 */
export async function probeKey(options) {
  const source = options !== null && typeof options === 'object' ? options : {};
  const key = typeof source.apiKey === 'string' ? source.apiKey.trim() : '';
  const fetchImpl = typeof source.fetchImpl === 'function' ? source.fetchImpl : globalThis.fetch;
  if (key === '') return { verified: false, message: '请先输入密钥' };
  if (typeof fetchImpl !== 'function') return { verified: null, message: '已保存，但当前运行环境无法联网校验密钥' };

  const timeoutMs = typeof source.timeoutMs === 'number' && source.timeoutMs > 0 ? source.timeoutMs : PROBE_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const response = await fetchImpl(modelsUrlFor(source.apiBase), {
      method: 'GET',
      headers: { authorization: 'Bearer ' + key, accept: 'application/json' },
      signal: controller.signal,
    });
    try {
      await response.text();
    } catch {
      // A body that cannot be read still leaves the status meaningful.
    }
    if (response.ok || response.status === 204) return { verified: true, message: '' };
    if (response.status === 401 || response.status === 403) {
      return { verified: false, message: 'SiliconFlow 拒绝了该密钥（HTTP ' + response.status + '），请确认密钥正确且已开通所选模型。' };
    }
    if (response.status === 429) {
      return { verified: null, message: 'SiliconFlow 限流，密钥已保存但未能校验，下一次请求会直接使用它。' };
    }
    return { verified: null, message: '校验接口返回 HTTP ' + response.status + '，密钥已保存但未能确认有效性。' };
  } catch (error) {
    const reason = timedOut ? '校验超时' : '无法连接 SiliconFlow';
    const detail = !timedOut && error instanceof Error ? '（' + String(error.message).slice(0, 120) + '）' : '';
    return { verified: null, message: '已保存，但' + reason + detail + '，下一次请求会直接使用它。' };
  } finally {
    clearTimeout(timer);
  }
}
