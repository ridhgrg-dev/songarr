import { browser } from '$app/environment';

const STORAGE_KEY = 'songarr_recent_searches';
const MAX_ITEMS = 8;

function loadInitial(): string[] {
	if (!browser) return [];
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return [];
		const parsed = JSON.parse(raw);
		if (Array.isArray(parsed)) {
			return parsed
				.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
				.slice(0, MAX_ITEMS);
		}
	} catch {
		// ignore storage errors
	}
	return [];
}

function saveItems(items: string[]) {
	if (!browser) return;
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
	} catch {
		// ignore storage errors
	}
}

class RecentSearchesStore {
	items = $state<string[]>(loadInitial());

	add(query: string) {
		const cleaned = query.trim();
		if (cleaned.length < 2) return;
		const filtered = this.items.filter((item) => item.toLowerCase() !== cleaned.toLowerCase());
		this.items = [cleaned, ...filtered].slice(0, MAX_ITEMS);
		saveItems(this.items);
	}

	remove(query: string) {
		this.items = this.items.filter((item) => item !== query);
		saveItems(this.items);
	}

	clear() {
		this.items = [];
		saveItems([]);
	}
}

export const recentSearches = new RecentSearchesStore();
