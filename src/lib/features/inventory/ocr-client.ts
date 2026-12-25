import { transport, type TransportClient } from '../../adapters';
import type { Result } from '../../errors';

export interface OcrExtractResult {
	text: string;
	engine: string;
	warnings: string[];
}

const IMAGE_SIGNATURES: { name: string; check: (b: Uint8Array) => boolean }[] = [
	{
		name: 'png',
		check: (b) => b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
	},
	{
		name: 'jpeg',
		check: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
	},
	{
		name: 'webp',
		check: (b) =>
			b.length >= 12 &&
			b[0] === 0x52 &&
			b[1] === 0x49 &&
			b[2] === 0x46 &&
			b[3] === 0x46 &&
			b[8] === 0x57 &&
			b[9] === 0x45 &&
			b[10] === 0x42 &&
			b[11] === 0x50
	},
	{
		name: 'bmp',
		check: (b) => b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d
	}
];

export function detectImageFormat(bytes: Uint8Array): string | null {
	for (const sig of IMAGE_SIGNATURES) {
		if (sig.check(bytes)) return sig.name;
	}
	return null;
}

export function bytesToBase64(bytes: Uint8Array): string {
	let binary = '';
	const chunkSize = 0x8000;
	for (let i = 0; i < bytes.length; i += chunkSize) {
		const chunk = bytes.subarray(i, i + chunkSize);
		binary += String.fromCharCode(...chunk);
	}
	return btoa(binary);
}

export async function extractImageText(
	bytes: Uint8Array,
	fileName: string,
	client: TransportClient = transport
): Promise<Result<OcrExtractResult>> {
	const imageBase64 = bytesToBase64(bytes);
	return client.call<OcrExtractResult>('extract_image_text', {
		imageBase64,
		fileName
	});
}
