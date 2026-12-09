const MAX_RAW_FILE_BYTES = 25 * 1024 * 1024;
const ALLOWED_IMAGE_EXTENSIONS = /\.(jpe?g|png|webp|heic|heif)$/i;

export interface PreparedScorecardImage {
  base64: string;
  mimeType: 'image/jpeg';
  previewDataUrl: string;
  width: number;
  height: number;
}

function loadImageElement(objectUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(
        new Error(
          'Could not decode that image format in your browser. Try taking a fresh JPEG/PNG photo.',
        ),
      );
    img.src = objectUrl;
  });
}

export async function prepareScorecardImage(
  file: File,
  maxDimension = 1800,
  quality = 0.85,
): Promise<PreparedScorecardImage> {
  if (!file) {
    throw new Error('No photo selected.');
  }

  const looksLikeImage =
    file.type.startsWith('image/') ||
    (!file.type && ALLOWED_IMAGE_EXTENSIONS.test(file.name));

  if (!looksLikeImage) {
    throw new Error('Please choose a valid image file (JPEG, PNG, or WebP).');
  }

  if (file.size > MAX_RAW_FILE_BYTES) {
    throw new Error('Photo file is too large (max 25MB).');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    const naturalWidth = img.naturalWidth || img.width;
    const naturalHeight = img.naturalHeight || img.height;

    if (!naturalWidth || !naturalHeight) {
      throw new Error('Unable to read image dimensions. Please retake the photo.');
    }

    const scale = Math.min(1, maxDimension / Math.max(naturalWidth, naturalHeight));
    const targetWidth = Math.max(1, Math.round(naturalWidth * scale));
    const targetHeight = Math.max(1, Math.round(naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Image processing is not supported in this browser.');
    }

    // Fill white background in case source PNG/WebP has transparency
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    const previewDataUrl = canvas.toDataURL('image/jpeg', quality);
    const commaIdx = previewDataUrl.indexOf(',');
    const base64 = commaIdx >= 0 ? previewDataUrl.slice(commaIdx + 1) : previewDataUrl;

    if (!base64) {
      throw new Error('Failed to encode scorecard photo.');
    }

    return {
      base64,
      mimeType: 'image/jpeg',
      previewDataUrl,
      width: targetWidth,
      height: targetHeight,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
