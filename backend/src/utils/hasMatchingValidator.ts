export function hasMatchingValidator(header: string | undefined, etag: string) {
  if (!header) return false;
  if (header.trim() === '*') return true;
  // GET uses weak comparison. An opaque tag may contain a comma, so don't
  // split the header on commas without respecting its quoted strings.
  for (const [, tag] of header.matchAll(/(?:^|,)\s*(?:W\/)?("[\x21\x23-\x7e\x80-\xff]*")\s*(?=,|$)/g)) {
    if (tag === etag.slice(2)) return true;
  }
  return false;
}
