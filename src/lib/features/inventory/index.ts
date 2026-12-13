import { transport, type TransportClient } from '../../adapters';
import type { NewProduct, Product, StockAdjustment } from '../../domain';
import type { Result } from '../../errors';

export * from './presentation';

export function createProduct(
	input: NewProduct,
	client: TransportClient = transport
): Promise<Result<Product>> {
	return client.call<Product>('create_product', { input });
}

export function listProducts(client: TransportClient = transport): Promise<Result<Product[]>> {
	return client.call<Product[]>('list_products');
}

export function adjustStock(
	input: StockAdjustment,
	client: TransportClient = transport
): Promise<Result<Product>> {
	return client.call<Product>('adjust_stock', { ...input });
}
