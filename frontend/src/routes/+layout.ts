import { clientMode, loginFor } from '$lib/utils/playerClient';
import { api } from '$lib/api/client';
import { AUTH_FREE_PATHS } from '$lib/constants';
import { DEFAULT_SOURCE, musicSourceStore } from '$lib/stores/musicSource';
import { authStore, type AuthUser } from '$lib/stores/authStore.svelte';
import { redirect } from '@sveltejs/kit';
import type { LayoutLoad } from './$types';

export const ssr = false;
export const prerender = false;

let setupComplete =
	typeof sessionStorage !== 'undefined' &&
	sessionStorage.getItem('songarr-setup-complete') === '1';

export const load: LayoutLoad = async ({ url }) => {
	const isAuthFree = AUTH_FREE_PATHS.some((path) => url.pathname.startsWith(path));

	// An authenticated session implies first-run setup has finished.
	if (authStore.isAuthenticated) {
		setupComplete = true;
		if (typeof sessionStorage !== 'undefined') {
			sessionStorage.setItem('songarr-setup-complete', '1');
		}
	}
	if (!setupComplete && !isAuthFree) {
		const status = await api.global
			.get<{ required: boolean }>('/api/v1/auth/setup/status')
			.catch(() => null);
		if (status?.required) {
			if (clientMode(url) === 'embedded') redirect(302, '/login?client=embedded&setup=1');
			redirect(302, '/setup');
		}
		if (status) {
			setupComplete = true;
			if (typeof sessionStorage !== 'undefined') {
				sessionStorage.setItem('songarr-setup-complete', '1');
			}
		}
	}

	if (!authStore.initialized && !isAuthFree) {
		try {
			const user = await api.global.get<AuthUser>('/api/v1/auth/me');
			authStore.setUser(user);
		} catch {
			authStore.clear();
		}
		authStore.markInitialized();
	}

	if (!isAuthFree && !authStore.isAuthenticated) redirect(302, loginFor(url));
	if (authStore.isAuthenticated) await musicSourceStore.load();

	return {
		primarySource: authStore.isAuthenticated ? musicSourceStore.getSource() : DEFAULT_SOURCE
	};
};
