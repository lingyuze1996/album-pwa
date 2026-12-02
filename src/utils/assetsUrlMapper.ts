export const getThumbnailUrl = (id: string): string => {
  return `/api/media/${encodeURIComponent(id)}/thumb`;
};

export const getPreviewUrl = (id: string): string => {
  return `/api/media/${encodeURIComponent(id)}/preview`;
};

export const getOriginalUrl = (id: string, download = false): string => {
  const base = `/api/media/${encodeURIComponent(id)}/original`;
  return download ? `${base}?download=1` : base;
};
