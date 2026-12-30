import { JSONObject } from 'harmony-types';
import { fetchApi } from './fetchapi';

export type InventoryResponse = {
	success: boolean,
	error?: string,
	result?: JSONObject
}

export type ItemPriceResponse = {
	success: boolean,
	error?: string,
	result?: {
		lowest_price: string,
		volume: string,
		median_price: string,
	}
}

export async function getUsers(): Promise<JSONObject | null> {
	const { requestId, response } = await fetchApi('get-users', 1) as { requestId: string, response: InventoryResponse };

	if (!response.success) {
		return null;
	}

	return response.result!;
}

export async function getInventory(steamId64: string, appId: number, contextId: number, userAgent: string, cookie: string): Promise<JSONObject | null> {
	const { requestId, response } = await fetchApi('get-inventory', 1, {
		steam_id64: steamId64,
		app_id: appId,
		context_id: contextId,
		user_agent:userAgent,
		cookie,
	}) as { requestId: string, response: InventoryResponse };

	if (!response.success) {
		return null;
	}

	return response.result!;
}

export async function getItemPrice(appId: number, marketHashName: string, currency = 1, userAgent: string, cookie: string): Promise<number> {
	const { requestId, response } = await fetchApi('get-item-price', 1, {
		app_id: appId,
		market_hash_name: marketHashName,
		currency,
		user_agent:userAgent,
		cookie,
	}) as { requestId: string, response: ItemPriceResponse };

	if (!response.success) {
		return -1;
	}

	return parseMarketPrice(response.result!.lowest_price ?? '0.00');
}

function parseMarketPrice(price: string): number {
	// For prices like 2,--€
	price = price.replace(',--', ',00');

	// Remove everything except digits, dot, comma
	price = price.replace(/[^0-9.,]+/g, '');

	// Figure out the decimal character
	const priceLength = price.length;
	const commaLastPos = price.lastIndexOf(',');
	const dotLastPos = price.lastIndexOf('.');

	if (commaLastPos === priceLength - 3) {
		// Comma is the decimal point, remove dots
		price = price.replaceAll('.', '');
		// Replace the comma with a dot
		price = price.replace(',', '.');
	} else if (dotLastPos === priceLength - 3) {
		// Dot is the decimal point, remove commas
		price = price.replaceAll(',', '');
	} else {
		// There is no decimal point, remove the thousand separator which can be dot or comma depending on the currency
		price = price.replace(/[.,]+/g, '');
	}

	return Number.parseFloat(price);
}
