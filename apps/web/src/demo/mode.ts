export function isDemoMode(): boolean {
  return typeof window !== "undefined" && /^\/demo\/?$/.test(window.location?.pathname ?? "");
}

export function openDemo(): void {
  if (isDemoMode()) window.location.reload();
  else window.location.assign("/demo");
}
