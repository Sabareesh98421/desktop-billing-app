export interface PageSlice<T> {
	items: T[];
	page: number;
	pageSize: number;
	totalItems: number;
	totalPages: number;
	startIndex: number;
	endIndex: number;
}

export function paginateItems<T>(items: readonly T[], page: number, pageSize: number): PageSlice<T> {
	const safeSize = Math.max(1, Math.trunc(pageSize) || 10);
	const totalItems = items.length;
	const totalPages = Math.max(1, Math.ceil(totalItems / safeSize));
	const safePage = Math.min(Math.max(1, Math.trunc(page) || 1), totalPages);
	const start = (safePage - 1) * safeSize;
	const sliced = items.slice(start, start + safeSize);
	return {
		items: sliced,
		page: safePage,
		pageSize: safeSize,
		totalItems,
		totalPages,
		startIndex: totalItems === 0 ? 0 : start + 1,
		endIndex: start + sliced.length
	};
}

export type PageToken = number | 'ellipsis';

export function buildVisiblePageNumbers(currentPage: number, totalPages: number): PageToken[] {
	if (totalPages <= 7) {
		return Array.from({ length: totalPages }, (_, i) => i + 1);
	}
	const pages: PageToken[] = [1];
	const left = Math.max(2, currentPage - 1);
	const right = Math.min(totalPages - 1, currentPage + 1);
	if (left > 2) pages.push('ellipsis');
	for (let p = left; p <= right; p++) pages.push(p);
	if (right < totalPages - 1) pages.push('ellipsis');
	pages.push(totalPages);
	return pages;
}
