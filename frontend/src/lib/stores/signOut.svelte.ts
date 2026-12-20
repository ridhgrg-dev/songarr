import { goto } from '$app/navigation';
import { api } from '$lib/api/client';
import { AUTH_ENDPOINTS } from '$lib/queries/auth/endpoints';
import { authStore } from '$lib/stores/authStore.svelte';
import { errorModal } from '$lib/stores/errorModal';
import { playerStore } from '$lib/stores/player.svelte';
import { loginFor } from '$lib/utils/playerClient';

let pending = $state(false);

export const signOut = {
	get pending() {
		return pending;
	},
	async run(url: URL): Promise<void> {
		if (pending) return;
		pending = true;
		try {
			playerStore.stop();
			const response = await api.global.post<Response>(AUTH_ENDPOINTS.logout, undefined, {
				raw: true,
				redirect: 'error'
			});
			if (response.status !== 204) throw new Error('Unexpected sign-out response');
		} catch {
			errorModal.show(
				'Could not sign out',
				'Your session may still be active. Try signing out again.'
			);
			pending = false;
			return;
		}

		authStore.clear();
		const loginUrl = loginFor(url);
		try {
			await goto(loginUrl, { replaceState: true });
		} catch {
			window.location.replace(loginUrl);
		} finally {
			pending = false;
		}
	}
};
