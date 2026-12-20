import { beforeEach, describe, expect, it, vi } from 'vitest';
import { goto } from '$app/navigation';
import { api } from '$lib/api/client';
import { authStore } from '$lib/stores/authStore.svelte';
import { errorModal } from '$lib/stores/errorModal';
import { playerStore } from '$lib/stores/player.svelte';
import { signOut } from './signOut.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$lib/api/client', () => ({ api: { global: { post: vi.fn() } } }));
vi.mock('$lib/stores/authStore.svelte', () => ({ authStore: { clear: vi.fn() } }));
vi.mock('$lib/stores/errorModal', () => ({ errorModal: { show: vi.fn() } }));
vi.mock('$lib/stores/player.svelte', () => ({ playerStore: { stop: vi.fn() } }));

describe('signing out', () => {
	const embedded = new URL('http://localhost/listen?client=embedded');

	beforeEach(() => {
		vi.resetAllMocks();
	});

	it('stays signed in after HTTP or network failure and can retry successfully', async () => {
		const post = vi.mocked(api.global.post);
		post.mockResolvedValueOnce(new Response(null, { status: 500 }));
		post.mockRejectedValueOnce(new TypeError('offline'));
		post.mockResolvedValueOnce(new Response(null, { status: 204 }));

		await signOut.run(embedded);
		await signOut.run(embedded);
		expect(post).toHaveBeenCalledWith('/api/v1/auth/logout', undefined, {
			raw: true,
			redirect: 'error'
		});
		expect(playerStore.stop).toHaveBeenCalledTimes(2);
		expect(errorModal.show).toHaveBeenCalledTimes(2);
		expect(authStore.clear).not.toHaveBeenCalled();
		expect(goto).not.toHaveBeenCalled();

		await signOut.run(embedded);
		expect(authStore.clear).toHaveBeenCalledOnce();
		expect(goto).toHaveBeenCalledWith('/login?client=embedded', { replaceState: true });
		expect(signOut.pending).toBe(false);
	});

	it('shares one pending request across sign-out controls', async () => {
		const response = Promise.withResolvers<Response>();
		vi.mocked(api.global.post).mockReturnValueOnce(response.promise);

		const first = signOut.run(embedded);
		expect(signOut.pending).toBe(true);
		await signOut.run(new URL('http://localhost/profile'));
		expect(api.global.post).toHaveBeenCalledOnce();

		response.resolve(new Response(null, { status: 204 }));
		await first;
		expect(signOut.pending).toBe(false);
	});
});
