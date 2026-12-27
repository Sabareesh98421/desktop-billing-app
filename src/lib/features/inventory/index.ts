import { transport, type TransportClient } from '../../adapters';
import type { NewProduct, Product, StockAdjustment, StockMovement, UpdateProduct } from '../../domain';
import type { Result } from '../../errors';

export * from './presentation';
export { default as AddProductDialog } from './AddProductDialog.svelte';
export { default as AdjustStockDialog } from './AdjustStockDialog.svelte';

export function createProduct(
	input: NewProduct,
	client: TransportClient = transport
): Promise<Result<Product>> {
	return client.call<Product>('create_product', { input });
}

export function updateProduct(
	input: UpdateProduct,
	client: TransportClient = transport
): Promise<Result<Product>> {
	return client.call<Product>('update_product', { input });
}

export function listProducts(client: TransportClient = transport): Promise<Result<Product[]>> {
	return client.call<Product[]>('list_products');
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
	client: TransportClient = transport
): Promise<Result<Product>> {
	return client.call<Product>('adjust_stock', { input });
}
