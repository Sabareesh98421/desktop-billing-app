import { transport, type TransportClient } from '../../adapters';
import type { TaxSettings } from '../../domain';
import type { Result } from '../../errors';

export {
	FORMULA_VARIABLES,
	INDIAN_STATES,
	calculateGstBreakdown,
	defaultTaxSettings,
	validateFormulaExpression
} from './tax';

export function getTaxSettings(client: TransportClient = transport): Promise<Result<TaxSettings>> {
	return client.call<TaxSettings>('get_tax_settings');
}

export function saveTaxSettings(
	input: TaxSettings,
	client: TransportClient = transport
): Promise<Result<TaxSettings>> {
	return client.call<TaxSettings>('save_tax_settings', { input });
}
