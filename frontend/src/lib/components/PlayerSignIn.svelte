<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onDestroy } from 'svelte';
	import { ExternalLink, Headphones } from 'lucide-svelte';
	import { ApiError, api } from '$lib/api/client';
	import { authStore } from '$lib/stores/authStore.svelte';
	import { toAuthUser, type AuthSessionUser } from '$lib/queries/auth/types';

	type Link = { code: string; secret: string; expires_in: number };

	let link = $state<Link | null>(null);
	let starting = $state(false);
	let error = $state('');
	let timer: ReturnType<typeof setTimeout> | undefined;
	let stopped = false;

	onDestroy(() => {
		stopped = true;
		clearTimeout(timer);
	});

	async function start() {
		starting = true;
		error = '';
		try {
			link = await api.global.post<Link>('/api/v1/auth/player/start', {});
		} catch {
			error = 'Could not start sign-in. Check your connection and try again.';
		} finally {
			starting = false;
		}
	}

	function watch(pending: Link) {
		if (timer) return;
		const deadline = Date.now() + pending.expires_in * 1000;
		async function poll() {
			if (stopped) return;
			try {
				const result = await api.global.post<{ user: AuthSessionUser | null }>(
					'/api/v1/auth/player/redeem',
					{ code: pending.secret }
				);
				if (stopped) return;
				if (result.user) {
					authStore.setUser(toAuthUser(result.user));
					await goto('/listen?client=embedded', { replaceState: true });
					return;
				}
			} catch (cause) {
				if (cause instanceof ApiError && cause.status === 410) {
					error = 'The sign-in expired. Start again to get a new code.';
					link = null;
					timer = undefined;
					return;
				}
			}
			if (Date.now() >= deadline) {
				error = 'The sign-in expired. Start again to get a new code.';
				link = null;
				timer = undefined;
				return;
			}
			if (!stopped) timer = setTimeout(poll, 2500);
		}
		timer = setTimeout(poll, 500);
	}
</script>

<main class="grid min-h-dvh place-items-center px-6">
	<section class="w-full max-w-sm rounded-3xl border border-white/10 bg-base-200 p-7">
		<Headphones class="mb-5 size-10 text-primary" />
		<h1 class="text-3xl font-semibold">Sign in to SongArr</h1>
		{#if page.url.searchParams.has('setup')}
			<p class="my-4 text-base-content/70">
				Set up your SongArr server in a browser, then come back to sign in.
			</p>
			<a href="/setup" data-sveltekit-reload rel="external" class="btn btn-primary w-full">
				Open web setup <ExternalLink class="size-4" />
			</a>
			<a href="/listen?client=embedded" class="btn btn-ghost mt-2 w-full">I finished setup</a>
		{:else if link}
			<p class="mt-3 text-base-content/70">
				Sign in in your browser, then approve the player with this code.
			</p>
			<p class="my-4 font-mono text-2xl tracking-widest">{link.code}</p>
			<a
				href="/auth/link?code={link.code}"
				rel="external noreferrer"
				class="btn btn-primary w-full"
				onclick={() => link && watch(link)}
				data-sveltekit-reload
			>
				Open browser <ExternalLink class="size-4" />
			</a>
		{:else}
			<p class="my-4 text-base-content/70">
				Use the sign-in methods enabled on your SongArr server.
			</p>
			<button type="button" class="btn btn-primary w-full" disabled={starting} onclick={start}>
				{starting ? 'Preparing sign-in…' : 'Continue in browser'}
			</button>
		{/if}
		{#if error}<p class="mt-4 text-error" role="alert">{error}</p>{/if}
	</section>
</main>
