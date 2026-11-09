import { getActiveTildeConfig } from "@tilde/config";

declare const TILDE_DEFINED_API_BASE_URL: string | undefined;

export const apiBaseUrlStorageKey = "tilde.apiBaseUrl";
const legacySessionTokenStorageKey = "tilde.sessionToken";
const legacyUserEmailStorageKey = "tilde.userEmail";
const legacyUserAdminStorageKey = "tilde.userAdmin";

export function defaultApiBaseUrl() {
  const activeConfig = getActiveTildeConfig();
  const releaseApiBaseUrl =
    normalizeStoredApiBaseUrl(definedTildeApiBaseUrl()) || activeConfig.apiBaseUrl;

  if (activeConfig.channel !== "dev") {
    localStorage.removeItem(apiBaseUrlStorageKey);
    return releaseApiBaseUrl;
  }

  return (
    normalizeStoredApiBaseUrl(localStorage.getItem(apiBaseUrlStorageKey)) ||
    releaseApiBaseUrl
  );
}

export function storeTildeApiBaseUrl(baseUrl: string) {
  localStorage.setItem(apiBaseUrlStorageKey, baseUrl);
}

// One-way cleanup for renderer-owned auth metadata left by builds before the
// HttpOnly-cookie/Main-owned bearer migration. TildeRootLayout runs it for both
// browser and Electron hosts when the app mounts.
export function scrubLegacyRendererAuthMetadata() {
  localStorage.removeItem(legacySessionTokenStorageKey);
  localStorage.removeItem(legacyUserEmailStorageKey);
  localStorage.removeItem(legacyUserAdminStorageKey);
}

function definedTildeApiBaseUrl() {
  return typeof TILDE_DEFINED_API_BASE_URL === "undefined"
    ? undefined
    : TILDE_DEFINED_API_BASE_URL.trim() || undefined;
}

function normalizeStoredApiBaseUrl(baseUrl: string | null | undefined) {
  if (!baseUrl || baseUrl === "/") {
    return undefined;
  }

  return baseUrl;
}
