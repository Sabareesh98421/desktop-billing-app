/**
 * Zero-dependency legacy Excel (.xls) workbook parser supporting:
 * 1. Binary BIFF8 / OLE2 Compound File (.xls)
 * 2. HTML-table .xls exports (common from Tally / Busy / Vyapar)
 * 3. SpreadsheetML XML 2003 (.xls)
 */

export interface LegacyWorkbookSheet {
	name: string;
	matrix: string[][];
}

const MAX_ROWS = 1000;
const MAX_COLS = 64;
const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

function hasMagic(bytes: Uint8Array, magic: number[]): boolean {
	if (bytes.length < magic.length) return false;
	for (let i = 0; i < magic.length; i++) {
		if (bytes[i] !== magic[i]) return false;
	}
	return true;
}

function decodeHtmlEntities(s: string): string {
	return s
		.replace(/&nbsp;/gi, ' ')
		.replace(/&lt;/gi, '<')
		.replace(/&gt;/gi, '>')
		.replace(/&quot;/gi, '"')
		.replace(/&apos;|&#39;/gi, "'")
		.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
		.replace(/&amp;/gi, '&');
}

function parseHtmlTableXls(text: string): LegacyWorkbookSheet[] {
	const matrix: string[][] = [];
	const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
	let rowMatch: RegExpExecArray | null;
	while ((rowMatch = rowRe.exec(text)) !== null && matrix.length < MAX_ROWS) {
		const cells: string[] = [];
		const cellRe = /<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi;
		let cellMatch: RegExpExecArray | null;
		while ((cellMatch = cellRe.exec(rowMatch[1])) !== null && cells.length < MAX_COLS) {
			const plain = decodeHtmlEntities(cellMatch[1].replace(/<[^>]+>/g, ' '))
				.replace(/\s+/g, ' ')
				.trim();
			cells.push(plain);
		}
		if (cells.some((c) => c.length > 0)) matrix.push(cells);
	}
	return matrix.length > 0 ? [{ name: 'Sheet1', matrix }] : [];
}

function parseSpreadsheetMlXls(text: string): LegacyWorkbookSheet[] {
	const sheets: LegacyWorkbookSheet[] = [];
	const wsRe = /<Worksheet\b([^>]*)>([\s\S]*?)<\/Worksheet>/gi;
	let wsMatch: RegExpExecArray | null;
	let idx = 1;
	while ((wsMatch = wsRe.exec(text)) !== null) {
		const attrs = wsMatch[1] ?? '';
		const nameMatch = attrs.match(/\bss:Name="([^"]*)"/i);
		const name = decodeHtmlEntities(nameMatch?.[1] || `Sheet${idx++}`);
		const body = wsMatch[2];
		const matrix: string[][] = [];
		const rowRe = /<Row\b[^>]*>([\s\S]*?)<\/Row>/gi;
		let rowMatch: RegExpExecArray | null;
		while ((rowMatch = rowRe.exec(body)) !== null && matrix.length < MAX_ROWS) {
			const row: string[] = [];
			const cellRe = /<Cell\b([^>]*)>([\s\S]*?)<\/Cell>/gi;
			let cellMatch: RegExpExecArray | null;
			while ((cellMatch = cellRe.exec(rowMatch[1])) !== null && row.length < MAX_COLS) {
				const idxAttr = cellMatch[1].match(/ss:Index="(\d+)"/i);
				if (idxAttr) {
					const target = Math.min(MAX_COLS, Math.max(0, Number(idxAttr[1]) - 1));
					while (row.length < target) row.push('');
				}
				const dataMatch = cellMatch[2].match(/<Data\b[^>]*>([\s\S]*?)<\/Data>/i);
				row.push(dataMatch ? decodeHtmlEntities(dataMatch[1]).trim() : '');
			}
			if (row.some((c) => c.length > 0)) matrix.push(row);
		}
		if (matrix.length > 0) sheets.push({ name, matrix });
	}
	return sheets;
}

// --- OLE2 Compound File + BIFF8 (.xls) reader ---

function readOle2Stream(data: Uint8Array, targetNames: string[]): Uint8Array | null {
	if (data.length < 512) return null;
	const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
	const sectorShift = view.getUint16(30, true);
	const miniSectorShift = view.getUint16(32, true);
	if (sectorShift < 9 || sectorShift > 12 || miniSectorShift < 5 || miniSectorShift > sectorShift) {
		return null;
	}
	const sectorSize = 1 << sectorShift;
	const miniSectorSize = 1 << miniSectorShift;
	const firstDirSector = view.getInt32(48, true);
	const miniStreamCutoff = view.getUint32(56, true);
	const firstMiniFatSector = view.getInt32(60, true);
	const firstDifatSector = view.getInt32(68, true);
	const difatCount = view.getUint32(72, true);

	const sectorOffset = (sec: number) => 512 + sec * sectorSize;
	const maxSectors = Math.floor((data.length - 512) / sectorSize);

	// Collect FAT sector indices from header DIFAT (109 entries) + DIFAT chain
	const fatSectors: number[] = [];
	for (let i = 0; i < 109; i++) {
		const s = view.getInt32(76 + i * 4, true);
		if (s >= 0 && s < maxSectors) fatSectors.push(s);
	}
	let difatSec = firstDifatSector;
	for (let step = 0; step < Math.min(difatCount, 128) && difatSec >= 0 && difatSec < maxSectors; step++) {
		const off = sectorOffset(difatSec);
		if (off + sectorSize > data.length) break;
		const entriesPerSec = sectorSize / 4 - 1;
		for (let i = 0; i < entriesPerSec; i++) {
			const s = view.getInt32(off + i * 4, true);
			if (s >= 0 && s < maxSectors) fatSectors.push(s);
		}
		difatSec = view.getInt32(off + entriesPerSec * 4, true);
	}

	const fat: number[] = [];
	for (const fs of fatSectors) {
		const off = sectorOffset(fs);
		if (off + sectorSize > data.length) continue;
		for (let i = 0; i < sectorSize / 4; i++) {
			fat.push(view.getInt32(off + i * 4, true));
		}
	}

	function readChain(startSec: number, expectedLen?: number): Uint8Array {
		const chunks: Uint8Array[] = [];
		let sec = startSec;
		const visited = new Set<number>();
		let total = 0;
		const limit = expectedLen ?? 25 * 1024 * 1024;
		while (sec >= 0 && sec < maxSectors && !visited.has(sec) && total < limit) {
			visited.add(sec);
			const off = sectorOffset(sec);
			if (off + sectorSize > data.length) break;
			chunks.push(data.subarray(off, off + sectorSize));
			total += sectorSize;
			sec = fat[sec] ?? -2;
		}
		const out = new Uint8Array(expectedLen !== undefined ? Math.min(expectedLen, total) : total);
		let pos = 0;
		for (const c of chunks) {
			const take = Math.min(c.length, out.length - pos);
			if (take <= 0) break;
			out.set(c.subarray(0, take), pos);
			pos += take;
		}
		return out;
	}

	const dirBytes = readChain(firstDirSector);
	const dirView = new DataView(dirBytes.buffer, dirBytes.byteOffset, dirBytes.byteLength);

	let rootStart = -2;
	let rootSize = 0;
	let foundStart = -2;
	let foundSize = 0;

	const lowerTargets = new Set(targetNames.map((n) => n.toLowerCase()));
	for (let off = 0; off + 128 <= dirBytes.length; off += 128) {
		const nameBytesLen = dirView.getUint16(off + 64, true);
		const objType = dirBytes[off + 66];
		if (objType === 0 || nameBytesLen < 2 || nameBytesLen > 64) continue;
		let name = '';
		for (let j = 0; j < nameBytesLen - 2; j += 2) {
			name += String.fromCharCode(dirView.getUint16(off + j, true));
		}
		const startSec = dirView.getInt32(off + 116, true);
		const size = dirView.getUint32(off + 120, true);
		if (objType === 5) {
			rootStart = startSec;
			rootSize = size;
		} else if (objType === 2 && lowerTargets.has(name.toLowerCase())) {
			foundStart = startSec;
			foundSize = size;
		}
	}

	if (foundStart < 0 || foundSize === 0 || foundSize > 25 * 1024 * 1024) return null;
	if (foundSize >= miniStreamCutoff || firstMiniFatSector < 0 || rootStart < 0) {
		return readChain(foundStart, foundSize);
	}

	// Read from MiniStream
	const miniStream = readChain(rootStart, rootSize);
	const miniFatBytes = readChain(firstMiniFatSector);
	const miniFatView = new DataView(
		miniFatBytes.buffer,
		miniFatBytes.byteOffset,
		miniFatBytes.byteLength
	);
	const miniFatCount = Math.floor(miniFatBytes.length / 4);
	const out = new Uint8Array(foundSize);
	let sec = foundStart;
	let pos = 0;
	const visited = new Set<number>();
	while (sec >= 0 && sec < miniFatCount && !visited.has(sec) && pos < foundSize) {
		visited.add(sec);
		const off = sec * miniSectorSize;
		if (off + miniSectorSize > miniStream.length) break;
		const take = Math.min(miniSectorSize, foundSize - pos);
		out.set(miniStream.subarray(off, off + take), pos);
		pos += take;
		sec = miniFatView.getInt32(sec * 4, true);
	}
	return out;
}

function decodeRkNumber(rk: number): number {
	const isDiv100 = (rk & 0x01) !== 0;
	const isInt = (rk & 0x02) !== 0;
	let val: number;
	if (isInt) {
		val = rk >> 2;
	} else {
		const buf = new ArrayBuffer(8);
		const dv = new DataView(buf);
		dv.setUint32(0, 0, true);
		dv.setUint32(4, rk & 0xfffffffc, true);
		val = dv.getFloat64(0, true);
	}
	return isDiv100 ? val / 100 : val;
}

function formatBiffNumber(num: number): string {
	if (!Number.isFinite(num)) return '';
	if (Number.isInteger(num)) return String(num);
	return String(Math.round(num * 10000) / 10000);
}

function parseSstRecords(records: { id: number; data: Uint8Array }[], startIdx: number): string[] {
	// Collect SST record + any immediately following CONTINUE (0x003C) records
	const chunks: Uint8Array[] = [records[startIdx].data];
	for (let i = startIdx + 1; i < records.length && records[i].id === 0x003c; i++) {
		chunks.push(records[i].data);
	}
	if (chunks[0].length < 8) return [];
	const dv0 = new DataView(chunks[0].buffer, chunks[0].byteOffset, chunks[0].byteLength);
	const uniqueCount = Math.min(dv0.getUint32(4, true), 200_000);

	let chunkIdx = 0;
	let pos = 8;

	function ensureBytes(n: number): boolean {
		while (chunkIdx < chunks.length && pos >= chunks[chunkIdx].length) {
			chunkIdx++;
			pos = 0;
		}
		return chunkIdx < chunks.length && pos + n <= chunks[chunkIdx].length;
	}
	function readU8(): number {
		if (!ensureBytes(1)) return 0;
		return chunks[chunkIdx][pos++];
	}
	function readU16(): number {
		if (!ensureBytes(2)) return 0;
		const v = chunks[chunkIdx][pos] | (chunks[chunkIdx][pos + 1] << 8);
		pos += 2;
		return v;
	}
	function readU32(): number {
		const lo = readU16();
		const hi = readU16();
		return (lo | (hi << 16)) >>> 0;
	}
	function skipBytes(n: number) {
		let rem = n;
		while (rem > 0 && chunkIdx < chunks.length) {
			const avail = chunks[chunkIdx].length - pos;
			if (avail <= 0) {
				chunkIdx++;
				pos = 0;
				continue;
			}
			const take = Math.min(avail, rem);
			pos += take;
			rem -= take;
		}
	}

	const strings: string[] = [];
	for (let s = 0; s < uniqueCount && chunkIdx < chunks.length; s++) {
		if (!ensureBytes(3)) break;
		const charLen = readU16();
		let flags = readU8();
		let isUtf16 = (flags & 0x01) !== 0;
		const hasAsian = (flags & 0x04) !== 0;
		const hasRich = (flags & 0x08) !== 0;
		const richRuns = hasRich ? readU16() : 0;
		const asianBytes = hasAsian ? readU32() : 0;

		let out = '';
		let charsLeft = charLen;
		while (charsLeft > 0 && chunkIdx < chunks.length) {
			if (pos >= chunks[chunkIdx].length) {
				chunkIdx++;
				pos = 0;
				if (chunkIdx >= chunks.length) break;
				// First byte of a CONTINUE record inside string characters is the encoding flag
				flags = chunks[chunkIdx][pos++];
				isUtf16 = (flags & 0x01) !== 0;
			}
			const bytesPerChar = isUtf16 ? 2 : 1;
			const availChars = Math.floor((chunks[chunkIdx].length - pos) / bytesPerChar);
			if (availChars <= 0) {
				chunkIdx++;
				pos = 0;
				continue;
			}
			const take = Math.min(charsLeft, availChars);
			for (let k = 0; k < take; k++) {
				if (isUtf16) {
					out += String.fromCharCode(
						chunks[chunkIdx][pos] | (chunks[chunkIdx][pos + 1] << 8)
					);
					pos += 2;
				} else {
					out += String.fromCharCode(chunks[chunkIdx][pos++]);
				}
			}
			charsLeft -= take;
		}
		if (richRuns > 0) skipBytes(richRuns * 4);
		if (asianBytes > 0) skipBytes(asianBytes);
		strings.push(out);
	}
	return strings;
}

function readBiffString(data: Uint8Array, offset: number, lenBytes: 1 | 2): string {
	if (offset + lenBytes + 1 > data.length) return '';
	const charLen =
		lenBytes === 1 ? data[offset] : data[offset] | (data[offset + 1] << 8);
	const flags = data[offset + lenBytes];
	const isUtf16 = (flags & 0x01) !== 0;
	let pos = offset + lenBytes + 1;
	let out = '';
	for (let i = 0; i < charLen; i++) {
		if (isUtf16) {
			if (pos + 2 > data.length) break;
			out += String.fromCharCode(data[pos] | (data[pos + 1] << 8));
			pos += 2;
		} else {
			if (pos + 1 > data.length) break;
			out += String.fromCharCode(data[pos++]);
		}
	}
	return out;
}

function parseBiff8Workbook(stream: Uint8Array): LegacyWorkbookSheet[] {
	const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
	const records: { id: number; offset: number; data: Uint8Array }[] = [];
	let pos = 0;
	while (pos + 4 <= stream.length) {
		const id = view.getUint16(pos, true);
		const len = view.getUint16(pos + 2, true);
		if (pos + 4 + len > stream.length) break;
		records.push({ id, offset: pos, data: stream.subarray(pos + 4, pos + 4 + len) });
		pos += 4 + len;
	}

	let sst: string[] = [];
	const sheetDefs: { name: string; bofOffset: number }[] = [];

	for (let i = 0; i < records.length; i++) {
		const rec = records[i];
		if (rec.id === 0x00fc && sst.length === 0) {
			sst = parseSstRecords(records, i);
		} else if (rec.id === 0x0085 && rec.data.length >= 8) {
			const dv = new DataView(rec.data.buffer, rec.data.byteOffset, rec.data.byteLength);
			const bofOffset = dv.getUint32(0, true);
			const sheetType = rec.data[5];
			if (sheetType === 0x00) {
				const name = readBiffString(rec.data, 6, 1) || `Sheet${sheetDefs.length + 1}`;
				sheetDefs.push({ name, bofOffset });
			}
		}
	}

	const sheets: LegacyWorkbookSheet[] = [];
	const bofLookup = new Map<number, number>();
	records.forEach((r, idx) => bofLookup.set(r.offset, idx));

	for (const def of sheetDefs) {
		const startIdx = bofLookup.get(def.bofOffset);
		if (startIdx === undefined) continue;

		const grid = new Map<number, string[]>();
		const setCell = (r: number, c: number, val: string) => {
			if (r < 0 || r >= MAX_ROWS || c < 0 || c >= MAX_COLS) return;
			let row = grid.get(r);
			if (!row) {
				row = [];
				grid.set(r, row);
			}
			while (row.length < c) row.push('');
			row[c] = val;
		};

		let pendingFormulaCell: { r: number; c: number } | null = null;
		for (let i = startIdx + 1; i < records.length; i++) {
			const rec = records[i];
			if (rec.id === 0x000a) break; // EOF
			const d = rec.data;
			const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);

			if (rec.id === 0x0207 && pendingFormulaCell) {
				// STRING record following a FORMULA record
				setCell(pendingFormulaCell.r, pendingFormulaCell.c, readBiffString(d, 0, 2));
				pendingFormulaCell = null;
				continue;
			}
			pendingFormulaCell = null;

			if (rec.id === 0x00fd && d.length >= 10) {
				// LABELSST
				const r = dv.getUint16(0, true);
				const c = dv.getUint16(2, true);
				const sstIdx = dv.getUint32(6, true);
				setCell(r, c, sst[sstIdx] ?? '');
			} else if (rec.id === 0x0204 && d.length >= 9) {
				// LABEL
				const r = dv.getUint16(0, true);
				const c = dv.getUint16(2, true);
				setCell(r, c, readBiffString(d, 6, 2));
			} else if (rec.id === 0x0203 && d.length >= 14) {
				// NUMBER
				const r = dv.getUint16(0, true);
				const c = dv.getUint16(2, true);
				setCell(r, c, formatBiffNumber(dv.getFloat64(6, true)));
			} else if (rec.id === 0x027e && d.length >= 10) {
				// RK
				const r = dv.getUint16(0, true);
				const c = dv.getUint16(2, true);
				setCell(r, c, formatBiffNumber(decodeRkNumber(dv.getInt32(6, true))));
			} else if (rec.id === 0x00bd && d.length >= 12) {
				// MULRK
				const r = dv.getUint16(0, true);
				const firstCol = dv.getUint16(2, true);
				const lastCol = dv.getUint16(d.length - 2, true);
				for (let c = firstCol, off = 4; c <= lastCol && off + 6 <= d.length - 2; c++, off += 6) {
					setCell(r, c, formatBiffNumber(decodeRkNumber(dv.getInt32(off + 2, true))));
				}
			} else if (rec.id === 0x0006 && d.length >= 14) {
				// FORMULA
				const r = dv.getUint16(0, true);
				const c = dv.getUint16(2, true);
				if (d[12] === 0xff && d[13] === 0xff) {
					if (d[6] === 0x00) {
						pendingFormulaCell = { r, c };
					} else if (d[6] === 0x01) {
						setCell(r, c, d[8] ? 'TRUE' : 'FALSE');
					}
				} else {
					setCell(r, c, formatBiffNumber(dv.getFloat64(6, true)));
				}
			}
		}

		const matrix = [...grid.entries()]
			.sort((a, b) => a[0] - b[0])
			.map(([, row]) => row)
			.filter((row) => row.some((c) => c.trim() !== ''));

		if (matrix.length > 0) sheets.push({ name: def.name, matrix });
	}

	return sheets;
}

export function parseLegacyXlsWorkbook(bytes: Uint8Array): LegacyWorkbookSheet[] {
	if (hasMagic(bytes, OLE2_MAGIC)) {
		const workbookStream = readOle2Stream(bytes, ['Workbook', 'Book']);
		if (!workbookStream) {
			throw new Error('Could not find Workbook stream inside legacy .xls file.');
		}
		const sheets = parseBiff8Workbook(workbookStream);
		if (sheets.length === 0) {
			throw new Error('No readable worksheet rows found in legacy .xls file.');
		}
		return sheets;
	}

	// Many Indian accounting tools export SpreadsheetML XML or HTML tables with a .xls extension
	const text = new TextDecoder('utf-8').decode(bytes);
	const sample = text.slice(0, 1024).toLowerCase();
	if (sample.includes('<worksheet') || sample.includes('<workbook')) {
		const sheets = parseSpreadsheetMlXls(text);
		if (sheets.length > 0) return sheets;
	}
	if (sample.includes('<tr')) {
		const sheets = parseHtmlTableXls(text);
		if (sheets.length > 0) return sheets;
	}

	throw new Error('Unsupported or corrupted .xls file format.');
}
