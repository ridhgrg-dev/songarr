import { clientMode, playerEntry } from '$lib/utils/playerClient';
import { authStore } from '$lib/stores/authStore.svelte';
import { redirect } from '@sveltejs/kit';
import type { LayoutLoad } from './$types';

export const ssr = false;

export const load: LayoutLoad = async ({ parent, url }) => {
	await parent();
	const mode = clientMode(url);
	if (mode !== 'web') redirect(302, playerEntry(mode));
	if (!authStore.isAdmin) {
		throw redirect(302, '/');
	}
};
