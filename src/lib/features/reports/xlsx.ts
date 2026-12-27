/**
 * Zero-dependency OpenXML (.xlsx) workbook writer for offline Excel exports & fallbacks.
 * Produces valid ZIP/OOXML workbooks readable by Microsoft Excel, LibreOffice Calc,
 * Google Sheets, and our own import-engine — with zero external libraries and zero float math.
 */

export interface XlsxNumericCell {
	/** Exact decimal string (e.g., "1234.50" or "-50.00") derived from integer minor units. */
	rawDecimal: string;
}

export type XlsxCellValue = string | number | XlsxNumericCell;

export interface XlsxSheetSpec {
	name: string;
	headers: string[];
	rows: XlsxCellValue[][];
}

const CRC32_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let i = 0; i < 256; i++) {
		let c = i;
		for (let k = 0; k < 8; k++) {
			c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		}
		table[i] = c >>> 0;
	}
	return table;
})();

function crc32(bytes: Uint8Array): number {
	let crc = 0xffffffff;
	for (let i = 0; i < bytes.length; i++) {
		crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function xmlEscape(raw: string): string {
	return raw
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;');
}

function neutralizeFormulaString(raw: string): string {
	return /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
}

function colLetter(colIndex: number): string {
	let n = colIndex + 1;
	let out = '';
	while (n > 0) {
		const rem = (n - 1) % 26;
		out = String.fromCharCode(65 + rem) + out;
		n = Math.floor((n - 1) / 26);
	}
	return out;
}

function sanitizeSheetName(raw: string, used: Set<string>): string {
	const cleaned = raw.replace(/[:\\/?*[\]]/g, ' ').trim().slice(0, 31) || 'Sheet';
	let candidate = cleaned;
	let suffix = 2;
	while (used.has(candidate.toLowerCase())) {
		const tag = ` ${suffix}`;
		candidate = `${cleaned.slice(0, Math.max(1, 31 - tag.length))}${tag}`;
		suffix += 1;
	}
	used.add(candidate.toLowerCase());
	return candidate;
}

/** Convert integer minor units into an exact decimal string for Excel numeric cells (no floats). */
export function minorUnitsToXlsxCell(minorUnits: number): XlsxNumericCell {
	const sign = minorUnits < 0 ? '-' : '';
	const abs = Math.abs(Math.trunc(minorUnits));
	const whole = Math.floor(abs / 100);
	const frac = String(abs % 100).padStart(2, '0');
	return { rawDecimal: `${sign}${whole}.${frac}` };
}

function buildWorksheetXml(sheet: XlsxSheetSpec): string {
	const colWidths = sheet.headers.map((h) => Math.max(12, Math.min(40, h.length + 4)));
	const allRows: Array<{ cells: XlsxCellValue[]; isHeader: boolean }> = [
		{ cells: sheet.headers, isHeader: true },
		...sheet.rows.map((cells) => ({ cells, isHeader: false }))
	];

	for (const r of allRows) {
		r.cells.forEach((cell, cIdx) => {
			const len =
				typeof cell === 'object' && cell !== null
					? cell.rawDecimal.length
					: String(cell).length;
			const current = colWidths[cIdx] ?? 12;
			colWidths[cIdx] = Math.min(44, Math.max(current, len + 3));
		});
	}

	const colsXml = colWidths
		.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
		.join('');

	const rowsXml = allRows
		.map((row, rIdx) => {
			const rowNum = rIdx + 1;
			const cellsXml = row.cells
				.map((val, cIdx) => {
					const ref = `${colLetter(cIdx)}${rowNum}`;
					const styleAttr = row.isHeader ? ' s="1"' : '';
					if (typeof val === 'number' && Number.isFinite(val)) {
						return `<c r="${ref}" t="n"${styleAttr}><v>${val}</v></c>`;
					}
					if (typeof val === 'object' && val !== null && 'rawDecimal' in val) {
						return `<c r="${ref}" t="n" s="${row.isHeader ? 1 : 2}"><v>${val.rawDecimal}</v></c>`;
					}
					const safe = xmlEscape(neutralizeFormulaString(String(val)));
					return `<c r="${ref}" t="inlineStr"${styleAttr}><is><t xml:space="preserve">${safe}</t></is></c>`;
				})
				.join('');
			return `<row r="${rowNum}">${cellsXml}</row>`;
		})
		.join('');

	return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<cols>${colsXml}</cols>
<sheetData>${rowsXml}</sheetData>
</worksheet>`;
}

interface ZipEntry {
	nameBytes: Uint8Array;
	data: Uint8Array;
	crc: number;
	offset: number;
}

function buildStoredZip(files: Array<{ name: string; content: string }>): Uint8Array {
	const encoder = new TextEncoder();
	const entries: ZipEntry[] = [];
	const parts: Uint8Array[] = [];
	let offset = 0;

	for (const file of files) {
		const nameBytes = encoder.encode(file.name);
		const data = encoder.encode(file.content);
		const crc = crc32(data);

		const header = new Uint8Array(30 + nameBytes.length);
		const dv = new DataView(header.buffer);
		dv.setUint32(0, 0x04034b50, true); // Local file header signature
		dv.setUint16(4, 20, true); // Version needed to extract (2.0)
		dv.setUint16(6, 0x0800, true); // UTF-8 flag
		dv.setUint16(8, 0, true); // Compression method: 0 (store)
		dv.setUint16(10, 0, true); // Mod time
		dv.setUint16(12, 0x599b, true); // Mod date
		dv.setUint32(14, crc, true);
		dv.setUint32(18, data.length, true);
		dv.setUint32(22, data.length, true);
		dv.setUint16(26, nameBytes.length, true);
		dv.setUint16(28, 0, true);
		header.set(nameBytes, 30);

		entries.push({ nameBytes, data, crc, offset });
		parts.push(header, data);
		offset += header.length + data.length;
	}

	const centralStart = offset;
	let centralSize = 0;
	for (const entry of entries) {
		const cd = new Uint8Array(46 + entry.nameBytes.length);
		const dv = new DataView(cd.buffer);
		dv.setUint32(0, 0x02014b50, true); // Central directory signature
		dv.setUint16(4, 20, true);
		dv.setUint16(6, 20, true);
		dv.setUint16(8, 0x0800, true);
		dv.setUint16(10, 0, true);
		dv.setUint16(12, 0, true);
		dv.setUint16(14, 0x599b, true);
		dv.setUint32(16, entry.crc, true);
		dv.setUint32(20, entry.data.length, true);
		dv.setUint32(24, entry.data.length, true);
		dv.setUint16(28, entry.nameBytes.length, true);
		dv.setUint16(30, 0, true);
		dv.setUint16(32, 0, true);
		dv.setUint16(34, 0, true);
		dv.setUint16(36, 0, true);
		dv.setUint32(38, 0, true);
		dv.setUint32(42, entry.offset, true);
		cd.set(entry.nameBytes, 46);
		parts.push(cd);
		centralSize += cd.length;
	}

	const eocd = new Uint8Array(22);
	const eocdView = new DataView(eocd.buffer);
	eocdView.setUint32(0, 0x06054b50, true);
	eocdView.setUint16(4, 0, true);
	eocdView.setUint16(6, 0, true);
	eocdView.setUint16(8, entries.length, true);
	eocdView.setUint16(10, entries.length, true);
	eocdView.setUint32(12, centralSize, true);
	eocdView.setUint32(16, centralStart, true);
	eocdView.setUint16(20, 0, true);
	parts.push(eocd);

	const totalLen = parts.reduce((sum, p) => sum + p.length, 0);
	const output = new Uint8Array(totalLen);
	let pos = 0;
	for (const p of parts) {
		output.set(p, pos);
		pos += p.length;
	}
	return output;
}

/** Build a multi-sheet OpenXML `.xlsx` binary workbook. */
export function buildXlsxWorkbookBytes(sheets: XlsxSheetSpec[]): Uint8Array {
	const usedNames = new Set<string>();
	const safeSheets = (sheets.length > 0 ? sheets : [{ name: 'Sheet1', headers: [], rows: [] }]).map(
		(s) => ({
			...s,
			name: sanitizeSheetName(s.name, usedNames)
		})
	);

	const contentTypesOverrides = safeSheets
		.map(
			(_, idx) =>
				`<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
		)
		.join('');

	const workbookSheetsXml = safeSheets
		.map(
			(s, idx) =>
				`<sheet name="${xmlEscape(s.name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`
		)
		.join('');

	const workbookRelsXml = safeSheets
		.map(
			(_, idx) =>
				`<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`
		)
		.join('');

	const styleRelId = `rId${safeSheets.length + 1}`;

	const files: Array<{ name: string; content: string }> = [
		{
			name: '[Content_Types].xml',
			content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
${contentTypesOverrides}
</Types>`
		},
		{
			name: '_rels/.rels',
			content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
		},
		{
			name: 'xl/workbook.xml',
			content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets>${workbookSheetsXml}</sheets>
</workbook>`
		},
		{
			name: 'xl/_rels/workbook.xml.rels',
			content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${workbookRelsXml}
<Relationship Id="${styleRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`
		},
		{
			name: 'xl/styles.xml',
			content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="2">
<font><sz val="10"/><name val="Calibri"/></font>
<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
</fonts>
<fills count="3">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF092B5D"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="3">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
</cellXfs>
</styleSheet>`
		}
	];

	safeSheets.forEach((sheet, idx) => {
		files.push({
			name: `xl/worksheets/sheet${idx + 1}.xml`,
			content: buildWorksheetXml(sheet)
		});
	});

	return buildStoredZip(files);
}
