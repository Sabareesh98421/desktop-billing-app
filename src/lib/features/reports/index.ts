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
