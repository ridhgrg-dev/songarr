import { browser } from '$app/environment';

const MODE_KEY = 'songarr-player-mode';
const RETURN_KEY = 'songarr-sign-in-return';

type ClientMode = 'web' | 'player' | 'embedded';

export function clientMode(url: URL): ClientMode {
	const mode = url.searchParams.get('client');
	if (url.pathname === '/listen' || url.pathname === '/login') {
		if (mode === 'embedded') return 'embedded';
		if (mode === 'player') return 'player';
	}
	const saved = browser ? sessionStorage.getItem(MODE_KEY) : null;
	return saved === 'embedded' || saved === 'player' ? saved : 'web';
}

export function saveClientMode(url: URL): void {
	if ((url.pathname === '/listen' || url.pathname === '/login') && url.searchParams.has('client')) {
		sessionStorage.setItem(MODE_KEY, clientMode(url));
	}
}

export function playerEntry(mode: ClientMode): string {
	return mode === 'embedded' ? '/listen?client=embedded' : '/listen?client=player';
}

export function loginFor(url: URL): string {
	const mode = clientMode(url);
	if (url.pathname === '/auth/link') {
		const code = url.searchParams.get('code') ?? '';
		if (/^[A-Z2-9]{10}$/.test(code)) {
			sessionStorage.setItem(RETURN_KEY, `/auth/link?code=${code}`);
		}
		return '/login';
	}
	if (mode === 'web') return '/login';
	return mode === 'embedded' ? '/login?client=embedded' : '/login?client=player';
}

export function loginDestination(url: URL): string {
	const destination = sessionStorage.getItem(RETURN_KEY);
	sessionStorage.removeItem(RETURN_KEY);
	if (destination && /^\/auth\/link\?code=[A-Z2-9]{10}$/.test(destination)) return destination;
	const mode = clientMode(url);
	return mode === 'web' ? '/' : playerEntry(mode);
}
