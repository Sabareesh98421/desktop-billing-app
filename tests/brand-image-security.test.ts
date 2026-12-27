import { describe, expect, it } from 'vitest';
import {
	inspectRawBrandImageBytes,
	isSafeBrandLogoDataUrl,
	matchAllowedBrandAspect,
	scrubPixelsForSteganography
} from '../src/lib/features/settings/brand-image';
import { normalizeUnit } from '../src/lib/features/inventory/import-engine';

function buildMinimalPng(width: number, height: number, extraChunk?: { type: string; data: Uint8Array }, trailingBytes?: Uint8Array): Uint8Array {
	const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
	const ihdrData = new Uint8Array(13);
	const view = new DataView(ihdrData.buffer);
	view.setUint32(0, width, false);
	view.setUint32(4, height, false);
	ihdrData[8] = 8; // bit depth
	ihdrData[9] = 6; // RGBA

	const makeChunk = (type: string, data: Uint8Array): number[] => {
		const len = data.length;
		const lenBytes = [(len >>> 24) & 0xff, (len >>> 16) & 0xff, (len >>> 8) & 0xff, len & 0xff];
		const typeBytes = Array.from(type).map((c) => c.charCodeAt(0));
		const crc = [0, 0, 0, 0];
		return [...lenBytes, ...typeBytes, ...Array.from(data), ...crc];
	};

	const chunks = [
		...sig,
		...makeChunk('IHDR', ihdrData),
		...(extraChunk ? makeChunk(extraChunk.type, extraChunk.data) : []),
		...makeChunk('IEND', new Uint8Array(0)),
		...(trailingBytes ? Array.from(trailingBytes) : [])
	];
	return new Uint8Array(chunks);
}

describe('brand-image security & anti-steganography sanitizer (#62)', () => {
	it('accepts valid 1:1 and 16:9 PNG brand logos within dimension bounds', () => {
		const sq = inspectRawBrandImageBytes(buildMinimalPng(256, 256));
		expect(sq.ok).toBe(true);
		if (sq.ok) {
			expect(sq.data.format).toBe('png');
			expect(sq.data.aspectPreset.id).toBe('1:1');
		}

		const wide = inspectRawBrandImageBytes(buildMinimalPng(640, 360));
		expect(wide.ok).toBe(true);
		if (wide.ok) expect(wide.data.aspectPreset.id).toBe('16:9');
	});

	it('rejects non-recommended aspect ratios, tiny images, and decompression bombs', () => {
		expect(matchAllowedBrandAspect(500, 100)).toBeNull();
		const weirdRatio = inspectRawBrandImageBytes(buildMinimalPng(500, 100));
		expect(weirdRatio.ok).toBe(false);

		const tooSmall = inspectRawBrandImageBytes(buildMinimalPng(32, 32));
		expect(tooSmall.ok).toBe(false);

		const bomb = inspectRawBrandImageBytes(buildMinimalPng(4096, 4096));
		expect(bomb.ok).toBe(false);
	});

	it('blocks SVG/XSS payloads, ZIP polyglots, and trailing steganography bytes after IEND', () => {
		const svgBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>');
		expect(inspectRawBrandImageBytes(svgBytes).ok).toBe(false);

		const trailingStego = buildMinimalPng(256, 256, undefined, new TextEncoder().encode('SECRET_PAYLOAD_AFTER_IEND'));
		const resTrailing = inspectRawBrandImageBytes(trailingStego);
		expect(resTrailing.ok).toBe(false);
		if (!resTrailing.ok) expect(resTrailing.error).toMatch(/trailing/i);

		const zipPolyglot = buildMinimalPng(256, 256, {
			type: 'tEXt',
			data: new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00])
		});
		const resZip = inspectRawBrandImageBytes(zipPolyglot);
		expect(resZip.ok).toBe(false);
		if (!resZip.ok) expect(resZip.error).toMatch(/polyglot/i);

		const scriptChunk = buildMinimalPng(256, 256, {
			type: 'tEXt',
			data: new TextEncoder().encode('<script>alert(1)</script>')
		});
		expect(inspectRawBrandImageBytes(scriptChunk).ok).toBe(false);
	});

	it('scrubs LSB steganography bits and zeroes hidden RGB on transparent pixels', () => {
		const rgba = new Uint8ClampedArray([
			255, 131, 67, 255, // opaque pixel with LSBs set (0b11)
			123, 234, 45, 0 // fully transparent pixel hiding data in RGB
		]);
		scrubPixelsForSteganography(rgba);
		expect(Array.from(rgba)).toEqual([252, 128, 64, 255, 0, 0, 0, 0]);
	});

	it('strictly validates safe PNG data URLs at runtime', () => {
		expect(isSafeBrandLogoDataUrl('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')).toBe(true);
		expect(isSafeBrandLogoDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=')).toBe(false);
		expect(isSafeBrandLogoDataUrl('javascript:alert(1)')).toBe(false);
		expect(isSafeBrandLogoDataUrl('')).toBe(false);
	});
});

describe('import engine strict Electrical & Plumbing unit allowlist (#64)', () => {
	it('normalizes valid units and clamps numeric or unknown strings to pcs', () => {
		expect(normalizeUnit('Box')).toBe('box');
		expect(normalizeUnit('MM')).toBe('mm');
		expect(normalizeUnit('COIL')).toBe('coil');
		expect(normalizeUnit('meters')).toBe('m');
		expect(normalizeUnit('20')).toBe('pcs');
		expect(normalizeUnit('30')).toBe('pcs');
		expect(normalizeUnit('random-junk-unit')).toBe('pcs');
	});
});
