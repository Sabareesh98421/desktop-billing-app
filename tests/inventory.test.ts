import { describe, expect, it } from 'vitest';
import type { TransportClient } from '../src/lib/adapters';
import type { Result } from '../src/lib/errors';
import type { Product } from '../src/lib/domain';
import { adjustStock, createProduct, listProducts } from '../src/lib/features/inventory';

const product: Product = {
	id: 'product-1',
	sku: 'SKU-001',
	name: 'Surgical gloves',
	unit: 'box',
	unitPriceMinor: 12_500,
	costPriceMinor: 0,
	taxRateBps: 1_800,
	reorderLevel: 5,
	stockOnHand: 0
};

function recordingTransport() {
	const calls: Array<{ command: string; payload?: Record<string, unknown> }> = [];
	const client: TransportClient = {
		driver: 'tauri',
		async call<T>(command: string, payload?: Record<string, unknown>): Promise<Result<T>> {
			calls.push({ command, payload });
			return { ok: true, data: product as T };
		}
	};
	return { calls, client };
}

describe('Inventory transport contract', () => {
	it('sends normalized product input to the create_product command', async () => {
		const { calls, client } = recordingTransport();
		const input = {
			sku: 'SKU-001',
			name: 'Surgical gloves',
			unit: 'box',
			unitPriceMinor: 12_500,
			taxRateBps: 1_800,
			reorderLevel: 5
		};

		const result = await createProduct(input, client);

		expect(result).toEqual({ ok: true, data: product });
		expect(calls).toEqual([{ command: 'create_product', payload: { input } }]);
	});

	it('loads the catalog through list_products without a payload', async () => {
		const { calls, client } = recordingTransport();

		await listProducts(client);

		expect(calls).toEqual([{ command: 'list_products', payload: undefined }]);
	});

	it('sends camelCase StockAdjustment input object to adjust_stock (Issue #3)', async () => {
		const { calls, client } = recordingTransport();

		await adjustStock({ productId: 'product-1', quantityDelta: -2, reason: 'Damage' }, client);

		expect(calls).toEqual([
			{
				command: 'adjust_stock',
				payload: {
					input: { productId: 'product-1', quantityDelta: -2, reason: 'Damage' }
				}
			}
		]);
	});
});
