let csrf = '';
export function setCsrf(value: string) {
  csrf = value;
}
export function csrfToken() {
  return csrf;
}
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}
export async function api<T>(
  path: string,
  method = 'GET',
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(`/api/v1${path}`, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(method === 'GET' ? {} : { 'X-CSRF-Token': csrf }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    let detail = `The service returned ${response.status}. Please try again.`;
    try {
      const result = await response.json();
      detail =
        typeof result.detail === 'string'
          ? result.detail
          : Array.isArray(result.detail)
            ? result.detail.map((error: { msg: string }) => error.msg).join(' ')
            : detail;
    } catch {
      /* A reverse proxy can return non-JSON errors. */
    }
    throw new ApiError(detail, response.status);
  }
  return response.status === 204 ? (undefined as T) : response.json();
}
export async function mediaLink(type: 'media' | 'outputs', id: string, variant: string) {
  return (await api<{ url: string }>(`/${type}/${id}/link?variant=${variant}`)).url;
}
export function errorMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : 'Something interrupted this request. Please retry.';
}
