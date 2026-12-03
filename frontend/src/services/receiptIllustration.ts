export function getReceiptIllustrationSource(imageUrl?: string | null) {
  if (!imageUrl) return undefined;

  try {
    const url = new URL(imageUrl);
    if (url.protocol !== 'https:') return undefined;

    if (url.origin === 'https://api.openverse.org') {
      const id = url.pathname.match(/^\/v1\/images\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\/thumb\/$/i)?.[1];
      return id ? `https://openverse.org/image/${id}` : undefined;
    }

    if (!['upload.wikimedia.org', 'thumb.wikimedia.org'].includes(url.hostname)) return undefined;
    const filename = url.pathname.match(/^\/wikipedia\/commons\/(?:thumb\/)?[a-f0-9]\/[a-f0-9]{2}\/([^/]+)(?:\/[^/]+)?$/)?.[1];
    return filename ? `https://commons.wikimedia.org/wiki/File:${filename}` : undefined;
  } catch {
    return undefined;
  }
}
