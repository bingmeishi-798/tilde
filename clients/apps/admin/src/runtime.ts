declare const TILDE_DEFINED_API_BASE_URL: string | undefined;

export function resolveAdminApiBaseUrl(value: string | undefined) {
  const apiBaseUrl = value?.trim();
  if (!apiBaseUrl) {
    throw new Error("Tilde Admin API base URL was not injected by the build.");
  }

  return apiBaseUrl;
}

export function adminApiBaseUrl() {
  return resolveAdminApiBaseUrl(
    typeof TILDE_DEFINED_API_BASE_URL === "undefined"
      ? undefined
      : TILDE_DEFINED_API_BASE_URL
  );
}
