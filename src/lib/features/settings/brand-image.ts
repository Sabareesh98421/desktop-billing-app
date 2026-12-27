/**
 * Security-reviewed Brand Logo validator & anti-steganography sanitizer (#62).
 *
 * Defenses enforced before any custom brand image is accepted or stored:
 * 1. Binary magic-byte inspection ONLY (PNG, JPEG, WebP) — blocks SVG/XSS, HTML, scripts, GIF/BMP.
 * 2. Polyglot & trailing-payload detection — rejects bytes appended after PNG IEND, JPEG EOI, or WebP RIFF,
 *    and blocks embedded ZIP (`PK\x03\x04`) or `<script` / `<?php` / `<svg` markers.
 * 3. Decompression-bomb guard — enforces 64..2048 px per axis and max 4,194,304 total pixels.
 * 4. Strict Brand Aspect Ratio allowlist — only 1:1 (Square), 4:3 (Badge), 16:9 (Header), 3:1 (Wordmark) (±6%).
 * 5. Anti-steganography pixel re-encoding — redraws onto a fresh clean canvas (strips 100% of EXIF/XMP/ICC/text
 *    chunks), zeroes hidden RGB in transparent pixels, and masks the 2 least-significant bits (LSB scrub) before
 *    emitting a clean PNG data URL capped at 256 KB.
 */

export const MAX_RAW_BRAND_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB raw upload cap
export const MAX_SANITIZED_DATA_URL_CHARS = 350_000; // ~256 KB base64 PNG cap
export const MIN_BRAND_EDGE_PX = 64;
export const MAX_BRAND_EDGE_PX = 2048;
export const MAX_BRAND_TOTAL_PIXELS = 4_194_304;
export const MAX_OUTPUT_EDGE_PX = 512;

export interface BrandAspectPreset {
	id: '1:1' | '4:3' | '16:9' | '3:1';
	label: string;
	ratio: number;
	recommended: string;
}

export const ALLOWED_BRAND_ASPECT_RATIOS: BrandAspectPreset[] = [
	{ id: '1:1', label: '1:1 Square', ratio: 1, recommended: '512 × 512 px' },
	{ id: '4:3', label: '4:3 Classic Badge', ratio: 4 / 3, recommended: '512 × 384 px' },
	{ id: '16:9', label: '16:9 Widescreen', ratio: 16 / 9, recommended: '512 × 288 px' },
	{ id: '3:1', label: '3:1 Wide Wordmark', ratio: 3, recommended: '512 × 171 px' }
];

const ASPECT_TOLERANCE = 0.06;

export type DetectedImageFormat = 'png' | 'jpeg' | 'webp';

export interface BrandImageInspection {
	format: DetectedImageFormat;
	width: number;
	height: number;
	aspectPreset: BrandAspectPreset;
}

export interface BrandLogoMeta {
	aspectLabel: string;
	width: number;
	height: number;
	sanitizedAt: string;
}

export interface SanitizedBrandLogo {
	dataUrl: string;
	meta: BrandLogoMeta;
}

export type BrandImageResult<T> = { ok: true; data: T } | { ok: false; error: string };

const SAFE_PNG_DATA_URL_RE = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;

export function isSafeBrandLogoDataUrl(value: unknown): value is string {
	return (
		typeof value === 'string' &&
		value.length > 32 &&
		value.length <= MAX_SANITIZED_DATA_URL_CHARS &&
		SAFE_PNG_DATA_URL_RE.test(value)
	);
}

export function matchAllowedBrandAspect(width: number, height: number): BrandAspectPreset | null {
	if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
		return null;
	}
	const actual = width / height;
	for (const preset of ALLOWED_BRAND_ASPECT_RATIOS) {
		if (Math.abs(actual - preset.ratio) / preset.ratio <= ASPECT_TOLERANCE) {
			return preset;
		}
	}
	return null;
}

function readU16BE(bytes: Uint8Array, offset: number): number {
	return (bytes[offset] << 8) | bytes[offset + 1];
}

function readU32BE(bytes: Uint8Array, offset: number): number {
	return (
		((bytes[offset] << 24) |
			(bytes[offset + 1] << 16) |
			(bytes[offset + 2] << 8) |
			bytes[offset + 3]) >>>
		0
	);
}

function readU32LE(bytes: Uint8Array, offset: number): number {
	return (
		(bytes[offset] |
			(bytes[offset + 1] << 8) |
			(bytes[offset + 2] << 16) |
			(bytes[offset + 3] << 24)) >>>
		0
	);
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
	let out = '';
	const end = Math.min(bytes.length, offset + length);
	for (let i = offset; i < end; i++) out += String.fromCharCode(bytes[i]);
	return out;
}

function containsPolyglotSignature(bytes: Uint8Array): string | null {
	// Reject ZIP/Office polyglot headers (`PK\x03\x04`) anywhere inside the file
	for (let i = 0; i + 3 < bytes.length; i++) {
		if (
			bytes[i] === 0x50 &&
			bytes[i + 1] === 0x4b &&
			bytes[i + 2] === 0x03 &&
			bytes[i + 3] === 0x04
		) {
			return 'Hidden archive (ZIP polyglot) detected inside image.';
		}
	}
	// Scan ASCII representation (case-insensitive) for active script/SVG/PHP payloads
	const sampleLen = Math.min(bytes.length, 262_144);
	let ascii = '';
	for (let i = 0; i < sampleLen; i++) {
		const b = bytes[i];
		ascii += b >= 32 && b <= 126 ? String.fromCharCode(b).toLowerCase() : ' ';
	}
	const dangerous = ['<script', '<?php', '<svg', 'javascript:', 'onload=', 'onerror='];
	for (const marker of dangerous) {
		if (ascii.includes(marker)) {
			return `Active script or markup payload ("${marker}") detected inside image.`;
		}
	}
	return null;
}

function inspectPng(bytes: Uint8Array): BrandImageResult<{ width: number; height: number }> {
	if (bytes.length < 33) return { ok: false, error: 'Truncated PNG file.' };
	// IHDR must be the first chunk at offset 8
	const ihdrLen = readU32BE(bytes, 8);
	const ihdrType = readAscii(bytes, 12, 4);
	if (ihdrType !== 'IHDR' || ihdrLen !== 13) {
		return { ok: false, error: 'Malformed PNG header (invalid IHDR chunk).' };
	}
	const width = readU32BE(bytes, 16);
	const height = readU32BE(bytes, 20);

	// Walk every PNG chunk strictly and reject trailing hidden bytes after IEND
	let pos = 8;
	let sawIend = false;
	while (pos + 12 <= bytes.length) {
		const chunkLen = readU32BE(bytes, pos);
		const chunkType = readAscii(bytes, pos + 4, 4);
		const nextPos = pos + 12 + chunkLen;
		if (nextPos > bytes.length || nextPos < pos) {
			return { ok: false, error: 'Malformed PNG chunk length.' };
		}
		if (chunkType === 'IEND') {
			sawIend = true;
			if (nextPos !== bytes.length) {
				return {
					ok: false,
					error: `Rejected: ${bytes.length - nextPos} hidden trailing bytes found after PNG IEND (possible steganography/polyglot).`
				};
			}
			break;
		}
		pos = nextPos;
	}
	if (!sawIend) {
		return { ok: false, error: 'Malformed PNG: missing IEND terminator.' };
	}
	return { ok: true, data: { width, height } };
}

function inspectJpeg(bytes: Uint8Array): BrandImageResult<{ width: number; height: number }> {
	if (bytes.length < 16) return { ok: false, error: 'Truncated JPEG file.' };
	let pos = 2;
	let width = 0;
	let height = 0;
	let sawEoi = false;

	while (pos + 1 < bytes.length) {
		if (bytes[pos] !== 0xff) {
			pos++;
			continue;
		}
		while (pos < bytes.length && bytes[pos] === 0xff) pos++;
		if (pos >= bytes.length) break;
		const marker = bytes[pos++];

		// Standalone markers without length
		if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
			continue;
		}
		if (marker === 0xd9) {
			sawEoi = true;
			const trailing = bytes.length - pos;
			if (trailing > 16) {
				return {
					ok: false,
					error: `Rejected: ${trailing} hidden trailing bytes found after JPEG EOI marker (possible steganography/polyglot).`
				};
			}
			break;
		}
		// Start of Scan: entropy-coded data follows until next non-stuffed 0xFF 0xD9
		if (marker === 0xda) {
			if (pos + 2 > bytes.length) return { ok: false, error: 'Truncated JPEG SOS segment.' };
			const sosLen = readU16BE(bytes, pos);
			pos += sosLen;
			while (pos + 1 < bytes.length) {
				if (bytes[pos] === 0xff && bytes[pos + 1] === 0xd9) {
					sawEoi = true;
					const trailing = bytes.length - (pos + 2);
					if (trailing > 16) {
						return {
							ok: false,
							error: `Rejected: ${trailing} hidden trailing bytes found after JPEG EOI marker (possible steganography/polyglot).`
						};
					}
					break;
				}
				pos++;
			}
			break;
		}
		if (pos + 2 > bytes.length) return { ok: false, error: 'Truncated JPEG segment.' };
		const segLen = readU16BE(bytes, pos);
		if (segLen < 2 || pos + segLen > bytes.length) {
			return { ok: false, error: 'Malformed JPEG segment length.' };
		}
		// SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15 carry dimensions
		const isSof =
			(marker >= 0xc0 && marker <= 0xc3) ||
			(marker >= 0xc5 && marker <= 0xc7) ||
			(marker >= 0xc9 && marker <= 0xcb) ||
			(marker >= 0xcd && marker <= 0xcf);
		if (isSof && segLen >= 7) {
			height = readU16BE(bytes, pos + 3);
			width = readU16BE(bytes, pos + 5);
		}
		pos += segLen;
	}

	if (!sawEoi) return { ok: false, error: 'Malformed JPEG: missing EOI terminator.' };
	if (width <= 0 || height <= 0) {
		return { ok: false, error: 'Could not verify JPEG dimensions.' };
	}
	return { ok: true, data: { width, height } };
}

function inspectWebp(bytes: Uint8Array): BrandImageResult<{ width: number; height: number }> {
	if (bytes.length < 30) return { ok: false, error: 'Truncated WebP file.' };
	const riffSize = readU32LE(bytes, 4);
	const expectedLen = riffSize + 8;
	if (bytes.length > expectedLen + 1) {
		return {
			ok: false,
			error: `Rejected: ${bytes.length - expectedLen} hidden trailing bytes found after WebP RIFF container.`
		};
	}
	const chunkType = readAscii(bytes, 12, 4);
	if (chunkType === 'VP8X' && bytes.length >= 30) {
		const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
		const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
		return { ok: true, data: { width, height } };
	}
	if (chunkType === 'VP8 ' && bytes.length >= 30) {
		const width = (bytes[26] | (bytes[27] << 8)) & 0x3fff;
		const height = (bytes[28] | (bytes[29] << 8)) & 0x3fff;
		return { ok: true, data: { width, height } };
	}
	if (chunkType === 'VP8L' && bytes.length >= 25 && bytes[20] === 0x2f) {
		const bits = readU32LE(bytes, 21);
		const width = 1 + (bits & 0x3fff);
		const height = 1 + ((bits >> 14) & 0x3fff);
		return { ok: true, data: { width, height } };
	}
	return { ok: false, error: 'Unsupported WebP bitstream layout.' };
}

export function inspectRawBrandImageBytes(bytes: Uint8Array): BrandImageResult<BrandImageInspection> {
	if (bytes.length === 0) {
		return { ok: false, error: 'Image file is empty.' };
	}
	if (bytes.length > MAX_RAW_BRAND_IMAGE_BYTES) {
		return {
			ok: false,
			error: 'Image exceeds the 2 MB maximum upload limit. Compress or resize it first.'
		};
	}

	// Strictly detect format via binary magic bytes (SVG, HTML, GIF, BMP are rejected here)
	let format: DetectedImageFormat | null = null;
	if (
		bytes.length >= 8 &&
		bytes[0] === 0x89 &&
		bytes[1] === 0x50 &&
		bytes[2] === 0x4e &&
		bytes[3] === 0x47 &&
		bytes[4] === 0x0d &&
		bytes[5] === 0x0a &&
		bytes[6] === 0x1a &&
		bytes[7] === 0x0a
	) {
		format = 'png';
	} else if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
		format = 'jpeg';
	} else if (
		bytes.length >= 12 &&
		readAscii(bytes, 0, 4) === 'RIFF' &&
		readAscii(bytes, 8, 4) === 'WEBP'
	) {
		format = 'webp';
	}

	if (!format) {
		return {
			ok: false,
			error: 'Only PNG, JPEG, or WebP raster brand logos are allowed (SVG, GIF, BMP, and scripts are blocked for security).'
		};
	}

	const polyglotErr = containsPolyglotSignature(bytes);
	if (polyglotErr) return { ok: false, error: polyglotErr };

	const dimRes =
		format === 'png'
			? inspectPng(bytes)
			: format === 'jpeg'
				? inspectJpeg(bytes)
				: inspectWebp(bytes);
	if (!dimRes.ok) return dimRes;

	const { width, height } = dimRes.data;
	if (width < MIN_BRAND_EDGE_PX || height < MIN_BRAND_EDGE_PX) {
		return {
			ok: false,
			error: `Image is too small (${width}×${height}px). Minimum allowed logo size is ${MIN_BRAND_EDGE_PX}×${MIN_BRAND_EDGE_PX}px.`
		};
	}
	if (
		width > MAX_BRAND_EDGE_PX ||
		height > MAX_BRAND_EDGE_PX ||
		width * height > MAX_BRAND_TOTAL_PIXELS
	) {
		return {
			ok: false,
			error: `Image dimensions (${width}×${height}px) exceed the ${MAX_BRAND_EDGE_PX}×${MAX_BRAND_EDGE_PX}px security cap.`
		};
	}

	const aspectPreset = matchAllowedBrandAspect(width, height);
	if (!aspectPreset) {
		const ratioText = (width / height).toFixed(2);
		return {
			ok: false,
			error: `Aspect ratio ${ratioText}:1 (${width}×${height}px) is not allowed. Use a standard brand ratio: 1:1 (Square), 4:3 (Badge), 16:9 (Header), or 3:1 (Wordmark).`
		};
	}

	return { ok: true, data: { format, width, height, aspectPreset } };
}

/**
 * Destroys LSB steganography & hidden transparent-channel payloads in raw RGBA pixel buffers
 * while keeping visual appearance indistinguishable to human eyes (max ±3/255 delta).
 */
export function scrubPixelsForSteganography(rgba: Uint8ClampedArray): void {
	for (let i = 0; i + 3 < rgba.length; i += 4) {
		if (rgba[i + 3] === 0) {
			rgba[i] = 0;
			rgba[i + 1] = 0;
			rgba[i + 2] = 0;
		} else {
			rgba[i] = rgba[i] & 0xfc;
			rgba[i + 1] = rgba[i + 1] & 0xfc;
			rgba[i + 2] = rgba[i + 2] & 0xfc;
		}
	}
}

export async function sanitizeBrandImageFile(file: File): Promise<BrandImageResult<SanitizedBrandLogo>> {
	if (file.size > MAX_RAW_BRAND_IMAGE_BYTES) {
		return {
			ok: false,
			error: 'Image exceeds the 2 MB maximum upload limit. Compress or resize it first.'
		};
	}
	const buf = await file.arrayBuffer();
	const bytes = new Uint8Array(buf);
	const inspected = inspectRawBrandImageBytes(bytes);
	if (!inspected.ok) return inspected;

	if (typeof document === 'undefined') {
		return { ok: false, error: 'Image canvas sanitizer requires a browser/webview context.' };
	}

	const mime =
		inspected.data.format === 'png'
			? 'image/png'
			: inspected.data.format === 'jpeg'
				? 'image/jpeg'
				: 'image/webp';
	const blob = new Blob([bytes], { type: mime });
	const objUrl = URL.createObjectURL(blob);

	try {
		const img = await new Promise<HTMLImageElement>((resolve, reject) => {
			const el = new Image();
			el.onload = () => resolve(el);
			el.onerror = () => reject(new Error('Image decode failed.'));
			el.src = objUrl;
		});

		const srcW = img.naturalWidth;
		const srcH = img.naturalHeight;
		if (srcW !== inspected.data.width || srcH !== inspected.data.height) {
			return {
				ok: false,
				error: 'Decoded image dimensions did not match binary header (possible malformed or spoofed file).'
			};
		}

		const scale = Math.min(1, MAX_OUTPUT_EDGE_PX / Math.max(srcW, srcH));
		const outW = Math.max(1, Math.round(srcW * scale));
		const outH = Math.max(1, Math.round(srcH * scale));

		const canvas = document.createElement('canvas');
		canvas.width = outW;
		canvas.height = outH;
		const ctx = canvas.getContext('2d', { willReadFrequently: true });
		if (!ctx) return { ok: false, error: 'Unable to initialize secure image canvas.' };

		ctx.clearRect(0, 0, outW, outH);
		ctx.drawImage(img, 0, 0, outW, outH);
		const frame = ctx.getImageData(0, 0, outW, outH);
		scrubPixelsForSteganography(frame.data);
		ctx.putImageData(frame, 0, 0);

		const cleanDataUrl = canvas.toDataURL('image/png');
		if (!isSafeBrandLogoDataUrl(cleanDataUrl)) {
			return {
				ok: false,
				error: 'Sanitized brand logo exceeded the 256 KB safe storage budget. Try a simpler logo or smaller dimensions.'
			};
		}

		return {
			ok: true,
			data: {
				dataUrl: cleanDataUrl,
				meta: {
					aspectLabel: inspected.data.aspectPreset.id,
					width: outW,
					height: outH,
					sanitizedAt: new Date().toISOString()
				}
			}
		};
	} catch {
		return {
			ok: false,
			error: 'Could not decode image cleanly. Upload a valid PNG, JPEG, or WebP logo.'
		};
	} finally {
		URL.revokeObjectURL(objUrl);
	}
}
