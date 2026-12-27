// Reports & Quick Query Agent (Tamil & SQL) feature barrel.
export {
	computeReportsAnalytics,
	type DailySalesPoint,
	type ReportsAnalytics,
	type TopSkuBar
} from './analytics';

export {
	buildMonthlyReportCsv,
	buildMonthlyReportHtml,
	buildMonthlyReportPdfBytes,
	buildMonthlyReportXlsxBytes,
	computeMonthlyReport,
	formatMonthLabel,
	parseMonthKey,
	printMonthlyReport,
	recentMonthKeys,
	toMonthKey,
	type MonthSummaryPoint,
	type MonthlyCombinedRow,
	type MonthlyPurchaseRow,
	type MonthlyReportData,
	type MonthlyReportOption,
	type MonthlySaleRow
} from './monthly';

export {
	buildXlsxWorkbookBytes,
	minorUnitsToXlsxCell,
	type XlsxCellValue,
	type XlsxNumericCell,
	type XlsxSheetSpec
} from './xlsx';
