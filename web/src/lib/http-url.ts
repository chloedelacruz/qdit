/**
 * A stored link, only when a browser would open it as a web page.
 *
 * `z.url()` accepts any scheme, `javascript:` included, so a URL a person typed
 * is checked again before it becomes an `href`.
 */
export function httpUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}
