/**
 * API client — single origin for REST calls, HttpOnly session cookie transport, typed errors.
 * Never persists raw JWT secrets in readable Web Storage (localStorage / sessionStorage).
 */
export const TOKEN_KEY = 'ndms.token';

export function clearLegacyToken(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore storage access errors
  }
}

export class ApiError extends Error {
  status: number;
  code?: string;
  body?: unknown;
  constructor(status: number, message: string, body?: unknown) {
    super(message);
    this.status = status;
    this.body = body;
    this.code = status === 403 && (body as any)?.error === 'MUST_CHANGE_PASSWORD' ? 'MUST_CHANGE_PASSWORD' : undefined;
  }
}

async function request<T = any>(method: string, path: string, opts: { body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Auth-Transport': 'cookie',
  };

  const res = await fetch(path, {
    method,
    headers,
    credentials: 'same-origin',
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    signal: opts.signal,
  });

  let data: any = null;
  try { data = await res.json(); } catch { data = null; }

  if (!res.ok) {
    throw new ApiError(res.status, data?.error || data?.message || `Request failed (${res.status})`, data);
  }
  return data as T;
}

export const api = {
  get: <T = any>(path: string, signal?: AbortSignal) => request<T>('GET', path, { signal }),
  post: <T = any>(path: string, body?: unknown, signal?: AbortSignal) => request<T>('POST', path, { body, signal }),
  put: <T = any>(path: string, body?: unknown, signal?: AbortSignal) => request<T>('PUT', path, { body, signal }),
  patch: <T = any>(path: string, body?: unknown, signal?: AbortSignal) => request<T>('PATCH', path, { body, signal }),
  delete: <T = any>(path: string, signal?: AbortSignal) => request<T>('DELETE', path, { signal }),
  /**
   * Authenticated binary download (CSV exports). Uses the same bearer token as
   * JSON requests, triggers a browser download and surfaces API errors as
   * ApiError instead of saving an error payload as a file.
   */
  download: async (path: string, fallbackFilename: string): Promise<string> => {
    const res = await fetch(path, { credentials: 'same-origin' });
    if (!res.ok) {
      let data: any = null;
      try { data = await res.json(); } catch { data = null; }
      throw new ApiError(res.status, data?.error || `Download failed (${res.status})`, data);
    }

    const disposition = res.headers.get('content-disposition') ?? '';
    const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
    const filename = match ? decodeURIComponent(match[1]) : fallbackFilename;

    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    return filename;
  },
};

export interface LoginResponse {
  token?: string;
  user: {
    id: string;
    username: string;
    email: string;
    fullName: string;
    roles: Array<'HOD' | 'FACULTY' | 'TG' | 'STUDENT'>;
    mustChangePassword: boolean;
  };
}

export interface MeResponse {
  user: LoginResponse['user'] & { facultyProfileId?: string; studentId?: string };
  profile: Record<string, any>;
}
