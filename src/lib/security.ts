const DEFAULT_FALLBACK_IMAGE =
  'https://images.unsplash.com/photo-1589829545856-d10d557cf95f?q=80&w=2070&auto=format&fit=crop';

/**
 * Validates that an image URL uses a safe scheme (https:, http:, or root-relative /path).
 * Blocks javascript:, data:, vbscript:, and malformed URLs.
 */
export function sanitizeImageUrl(url: string | undefined | null, fallback = DEFAULT_FALLBACK_IMAGE): string {
  if (!url || typeof url !== 'string') return fallback;
  const trimmed = url.trim();
  if (!trimmed) return fallback;

  // Allow safe relative paths like /images/... (reject protocol-relative //evil.com)
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return fallback;
  }

  return fallback;
}

/**
 * Validates that a link href uses a safe scheme (https:, http:, mailto:, tel:, or root-relative /path).
 */
export function sanitizeHref(href: string | undefined | null): string | null {
  if (!href || typeof href !== 'string') return null;
  const trimmed = href.trim();
  if (!trimmed) return null;

  if ((trimmed.startsWith('/') && !trimmed.startsWith('//')) || trimmed.startsWith('#')) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === 'https:' ||
      parsed.protocol === 'http:' ||
      parsed.protocol === 'mailto:' ||
      parsed.protocol === 'tel:'
    ) {
      return parsed.toString();
    }
  } catch {
    return null;
  }

  return null;
}
