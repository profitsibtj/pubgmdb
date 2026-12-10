const apiOrigin = import.meta.env.VITE_API_URL?.trim().replace(/\/+$/, "") || "";

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
  }
}

export async function apiRequest<T>(
  path: string,
  { token, method = "GET", body }: { token?: string | null; method?: string; body?: unknown } = {}
): Promise<T> {
  const headers = new Headers();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (body !== undefined) headers.set("Content-Type", "application/json");

  const response = await fetch(`${apiOrigin}/api${path}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    throw new ApiError(
      data?.message || data?.error || (response.ok ? "The API returned an invalid response." : `Request failed (${response.status}).`),
      response.status,
      data?.error
    );
  }
  return data;
}
