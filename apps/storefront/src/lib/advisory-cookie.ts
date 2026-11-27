/**
 * The ids in the dismissed-advisories cookie's value (comma-separated UUIDs;
 * `DISMISSED_ADVISORIES_COOKIE` in `@ota/domain`, M7 D8): a per-browser
 * convenience for info and caution advisories. Critical advisories are never
 * dismissed; they are acknowledged.
 */
export function parseDismissed(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => /^[0-9a-f-]{36}$/i.test(id));
}
