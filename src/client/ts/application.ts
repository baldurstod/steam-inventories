
import { JSONObject } from 'harmony-types';
import { createElement } from 'harmony-ui';
import { getInventory, getItemPrice, getUsers } from './api';
import { getCurrency } from './currencies';

export const ITEM_QTY_THRESHOLD = 10;
export const MARKET_IMG_PREFIX = 'https://community.akamai.steamstatic.com/economy/image/';

class Application {
	#htmlTextArea!: HTMLTextAreaElement;
	#htmlUserAgent!: HTMLInputElement;
	#htmlCookie!: HTMLInputElement;
	#htmlAssets!: HTMLElement;
	#htmlAssetsList!: HTMLElement;
	#htmlSort?: HTMLElement;
	#htmlTotal?: HTMLElement;
	#inventories = new Map<string, Map<string, number>>();
	//#total = new Map<string, number>();
	#schema = new Map();
	#totalItems = 0;
	#users = new Map<string, string>();

	constructor() {
		this.#initHTML();
	}

	#initHTML() {
		this.#htmlTextArea = createElement('textarea', {
			parent: document.body,

		});
		this.#htmlUserAgent = createElement('input', {
			parent: document.body,
		});
		this.#htmlCookie = createElement('input', {
			parent: document.body,
		});

		createElement('button', {
			parent: document.body,
			innerText: 'go',
			$click: () => this.#listInventories(),
		});

		this.#htmlAssets = createElement('div', {
			parent: document.body,
			child: this.#htmlAssetsList = createElement('div'),
		});

		getUsers().then(j => {
			if (!j) {
				return;
			}
			const users = j.users as JSONObject;
			let value = '';
			for (let user in users) {
				const name = users[user] as string;
				this.#users.set(user, name);
				value += user + '\n';
			}

			this.#htmlTextArea.value = value;
		});
	}

	async #listInventories(): Promise<void> {
		var lines = this.#htmlTextArea.value.split('\n');
		const inventories = [440, 570, 730];
		this.#inventories.clear();
		this.#inventories.set('total', new Map());
		for (let line of lines) {
			const result = /(\d*)/.exec(line);
			if (result && result.length > 1) {
				line = result[1]!;
			}
			//console.info(line);
			this.#inventories.set(line, new Map());
			for (const inventory of inventories) {
				const result = await getInventory(line, inventory, 2, this.#htmlUserAgent.value, this.#htmlCookie.value);
				//console.info(result);
				if (result) {
					this.#processInventory(line, result);
				}
			}
		}
		await this.#updateDocument();
	}

	#processInventory(steamId64: string, inventoryJson: JSONObject) {
		//this.#totalSlots += inventoryJson.result.num_backpack_slots ?? 0;
		console.log(inventoryJson);
		let items = inventoryJson.assets;
		if (items) {
			this.#totalItems += inventoryJson.total_inventory_count as number;
			for (let item of items as JSONObject[]) {
				this.#addInventory(steamId64, item.classid as string);
				this.#addInventory('total', item.classid as string);
			}
		}

		const descriptions = inventoryJson.descriptions;
		if (descriptions) {
			for (let description of descriptions as JSONObject[]) {
				this.#schema.set(description.classid, description);
			}
		}
	}

	#addInventory(steamId64: string, defIndex: string) {
		const userInventory = this.#inventories.get(steamId64);
		if (!userInventory) {
			return;
		}
		if (userInventory.has(defIndex)) {
			userInventory.set(defIndex, userInventory.get(defIndex)! + 1);
		} else {
			userInventory.set(defIndex, 1);
		}
	}

	async #updateDocument(): Promise<void> {
		const currency = 3;/*TODO: setup a const*/
		this.#inventories.get('total')![Symbol.iterator] = function* (): MapIterator<[string, number]> {
			yield* [...this.entries()].sort(
				(a, b) => {
					return a[1] < b[1] ? 1 : -1;
				}
			);
		}

		if (!this.#htmlTotal) {
			this.#htmlTotal = createElement('div', {
				before: this.#htmlAssetsList,
			});
		}

		const sortAssets = () => {
			for (const asset of assets) {
				this.#htmlAssetsList.append(asset.item);
			}
		}

		if (!this.#htmlSort) {
			this.#htmlSort = createElement('div', {
				before: this.#htmlAssetsList,
				childs: [
					createElement('button', {
						innerText: 'Sort by count',
						$click: () => sortByCount(),
					}),
					createElement('button', {
						innerText: 'Sort by item price',
						$click: () => sortByItemPrice(),
					}),
					createElement('button', {
						innerText: 'Sort by total price',
						$click: () => sortByTotalPrice(),
					}),
				],
			});
		}

		let totalPrice = 0;
		const assets = new Set<Asset>();
		for (let [defindex, total] of this.#inventories.get('total')!) {
			if ((total as number) > ITEM_QTY_THRESHOLD) {
				console.error(defindex, total);

				const perUser = new Map<string, number>();
				for (let [user, def] of this.#inventories) {
					if (user === 'total') {
						continue;
					}

					const count = def.get(defindex);
					if (count !== undefined) {
						perUser.set(user, count);
					}
				}

				const asset = await this.#createItem(defindex, total, currency, perUser);
				if (asset) {
					totalPrice += asset.totalPrice;
					assets.add(asset);
				}
			}
		}

		this.#htmlTotal.innerText = totalPrice.toLocaleString(undefined, { style: 'currency', currency: getCurrency(currency) ?? 'USD' });

		//console.error(this.inventories);
		//console.error(this.schema);
		//console.error(this.#totalSlots, this.#totalItems);

		function sortByCount() {
			assets[Symbol.iterator] = function* (): SetIterator<Asset> {
				yield* [...this.values()].sort(
					(a, b) => {
						return a.count < b.count ? 1 : -1;
					}
				);
			}
			sortAssets();
		}

		function sortByItemPrice() {
			assets[Symbol.iterator] = function* (): SetIterator<Asset> {
				yield* [...this.values()].sort(
					(a, b) => {
						return a.itemPrice < b.itemPrice ? 1 : -1;
					}
				);
			}
			sortAssets();
		}

		function sortByTotalPrice() {
			assets[Symbol.iterator] = function* (): SetIterator<Asset> {
				yield* [...this.values()].sort(
					(a, b) => {
						return a.totalPrice < b.totalPrice ? 1 : -1;
					}
				);
			}
			sortAssets();
		}
	}

	async #createItem(defindex: string, count: number, currency: number, perUser: Map<string, number>): Promise<Asset | null> {
		let totalPrice = 0;
		let itemPrice = 0;
		let itemSchema = this.#schema.get(defindex);
		if (itemSchema) {
			const market_hash_name = itemSchema.market_hash_name;
			if (market_hash_name) {
				itemPrice = await getItemPrice(itemSchema.appid, itemSchema.market_hash_name, currency, this.#htmlUserAgent.value, this.#htmlCookie.value);
				if (itemPrice !== -1) {
					totalPrice = itemPrice * count;
				}
			}

			let htmlPerUser: HTMLElement;
			const html = createElement('div', {
				parent: this.#htmlAssetsList,
				style: 'display: flex;align-items: center;font-family: sans-serif;gap:0.5rem;font-size: 1em;',
				childs: [
					createElement('img', {
						style: 'width: 150px;',
						src: MARKET_IMG_PREFIX + itemSchema.icon_url,
					}) as HTMLImageElement,
					createElement('div', {
						innerText: String(count),
					}),
					createElement('div', {
						innerText: itemSchema.name,
					}),
					createElement('div', {
						innerText: `@${itemPrice.toLocaleString(undefined, { style: 'currency', currency: getCurrency(currency) ?? 'USD' })}`,
					}),
					createElement('div', {
						innerText: totalPrice.toLocaleString(undefined, { style: 'currency', currency: getCurrency(currency) ?? 'USD' }),
					}),
					htmlPerUser = createElement('div', {
					}),
				],
			});

			for (const [user, count] of perUser) {
				let name = this.#users.get(user) ?? user;
				createElement('div', {
					parent: htmlPerUser,
					innerText: `${name} ${count}`,
				});
			}

			return {
				item: html,
				count,
				itemPrice,
				totalPrice
			};
		}
		return null;
	}
}
const app = new Application();

type Asset = {
	item: HTMLElement,
	count: number,
	itemPrice: number,
	totalPrice: number,
}
