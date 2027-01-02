import { transport, type TransportClient } from '../../adapters';
import type { NewProduct, Product, StockAdjustment, StockMovement, UpdateProduct } from '../../domain';
import type { Result } from '../../errors';
import { queryCache } from '../../state/cache.svelte';

export * from './presentation';
export { default as AddProductDialog } from './AddProductDialog.svelte';
export { default as AdjustStockDialog } from './AdjustStockDialog.svelte';

export const BULK_IMPORT_RATE_LIMIT = 500;

export function createProduct(
	input: NewProduct,
	client: TransportClient = transport,
	opts?: { bulkImport?: boolean }
): Promise<Result<Product>> {
	if (client !== transport) return client.call<Product>('create_product', { input });
	return queryCache.runMutation(
		'create_product',
		() => client.call<Product>('create_product', { input }),
		{
			invalidate: ['products'],
			...(opts?.bulkImport ? { rateLimitPer10s: BULK_IMPORT_RATE_LIMIT } : {})
		}
	);
}

export function updateProduct(
	input: UpdateProduct,
	client: TransportClient = transport
): Promise<Result<Product>> {
	if (client !== transport) return client.call<Product>('update_product', { input });
	return queryCache.runMutation(
		'update_product',
		() => client.call<Product>('update_product', { input }),
		{ invalidate: ['products'] }
	);
}

export function listProducts(client: TransportClient = transport): Promise<Result<Product[]>> {
	if (client !== transport) return client.call<Product[]>('list_products');
	return queryCache.getOrFetch('products', () => client.call<Product[]>('list_products'));
}

export function listStockMovements(
	productId: string,
	client: TransportClient = transport
): Promise<Result<StockMovement[]>> {
	return client.call<StockMovement[]>('list_stock_movements', { productId });
}

export function listAllStockMovements(
	client: TransportClient = transport
): Promise<Result<StockMovement[]>> {
	return client.call<StockMovement[]>('list_all_stock_movements');
}

export function adjustStock(
	input: StockAdjustment,
	client: TransportClient = transport,
	opts?: { bulkImport?: boolean }
): Promise<Result<Product>> {
	if (client !== transport) return client.call<Product>('adjust_stock', { input });
	return queryCache.runMutation(
		'adjust_stock',
		() => client.call<Product>('adjust_stock', { input }),
		{
			invalidate: ['products', 'stockMovements'],
			...(opts?.bulkImport ? { rateLimitPer10s: BULK_IMPORT_RATE_LIMIT } : {})
		}
	);
}
