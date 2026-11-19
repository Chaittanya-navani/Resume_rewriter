export class ApiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export function getApiBaseUrl() {
  const configuredUrl = process.env.NEXT_PUBLIC_API_BASE_URL
    ?.trim()
    .replace(/\/+$/, "");
  const baseUrl =
    configuredUrl ||
    (process.env.NODE_ENV === "development" ? "http://localhost:5000" : "");

  if (!baseUrl) {
    throw new ApiError("NEXT_PUBLIC_API_BASE_URL is not configured.");
  }

  return baseUrl;
}

export function clearAuthSession() {
  if (typeof window !== "undefined") {
    window.localStorage?.removeItem("token");
  }
}

function redirectToLogin() {
  if (typeof window === "undefined") return;
  clearAuthSession();
  if (window.location?.pathname !== "/") {
    window.location?.replace("/");
  }
}

function isFormData(body) {
  return typeof FormData !== "undefined" && body instanceof FormData;
}

function isJsonBody(body) {
  if (body === null || typeof body !== "object" || isFormData(body)) {
    return false;
  }
  if (
    (typeof Blob !== "undefined" && body instanceof Blob) ||
    body instanceof ArrayBuffer ||
    ArrayBuffer.isView(body) ||
    (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams)
  ) {
    return false;
  }
  return true;
}

async function getErrorMessage(response) {
  let responseText = "";
  try {
    responseText = await response.text();
  } catch {
    return `Request failed with HTTP ${response.status}.`;
  }

  if (!responseText) {
    return `Request failed with HTTP ${response.status}.`;
  }

  try {
    const body = JSON.parse(responseText);
    if (typeof body?.error === "string" && body.error.trim()) {
      return body.error;
    }
    if (typeof body?.message === "string" && body.message.trim()) {
      return body.message;
    }
    return `Request failed with HTTP ${response.status}.`;
  } catch {
    const details = responseText
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 240);
    return details || `Request failed with HTTP ${response.status}.`;
  }
}

async function getJsonResponse(response) {
  const responseText = await response.text();
  if (!responseText.trim()) return null;

  try {
    return JSON.parse(responseText);
  } catch {
    throw new ApiError(
      `The backend returned an invalid JSON response (HTTP ${response.status}).`,
      response.status
    );
  }
}

export async function apiRequest(
  path,
  {
    method = "GET",
    body,
    headers: initialHeaders,
    responseType = "json",
    auth = true,
    ...fetchOptions
  } = {}
) {
  const headers = new Headers(initialHeaders);
  if (auth) {
    const token =
      typeof window === "undefined"
        ? null
        : window.localStorage?.getItem("token");
    if (!token) {
      redirectToLogin();
      throw new ApiError("Please sign in to continue.", 401);
    }
    headers.set("Authorization", `Bearer ${token}`);
  }

  let requestBody = body;
  if (isFormData(body)) {
    headers.delete("Content-Type");
  } else if (isJsonBody(body)) {
    headers.set("Content-Type", "application/json");
    requestBody = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(`${getApiBaseUrl()}${path}`, {
      ...fetchOptions,
      method,
      headers,
      body: requestBody,
    });
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error?.name === "AbortError") throw error;
    throw new ApiError("Unable to connect to the backend. Please try again.");
  }

  if (!response.ok) {
    const message = await getErrorMessage(response);
    if (response.status === 401 && auth) {
      redirectToLogin();
    }
    throw new ApiError(message, response.status);
  }

  if (responseType === "blob") {
    return response.blob();
  }
  if (responseType !== "json") {
    throw new ApiError(`Unsupported response type: ${responseType}`);
  }
  return getJsonResponse(response);
}
