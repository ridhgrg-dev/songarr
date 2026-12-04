<script lang="ts">
	import { page } from '$app/state';
	import { Check, Headphones } from 'lucide-svelte';
	import { api } from '$lib/api/client';
	import { authStore } from '$lib/stores/authStore.svelte';

	const code = $derived(page.url.searchParams.get('code') ?? '');
	const valid = $derived(/^[A-Z2-9]{10}$/.test(code));
	let busy = $state(false);
	let approved = $state(false);
	let error = $state('');

	async function approve() {
		busy = true;
		error = '';
		try {
			await api.global.post('/api/v1/auth/player/approve', { code });
			approved = true;
		} catch {
			error = 'Could not approve this code. Start sign-in again from the player.';
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head>
	<title>Connect SongArr Player</title>
	<meta name="referrer" content="no-referrer" />
</svelte:head>

<main class="grid min-h-dvh place-items-center px-6">
	<section class="w-full max-w-sm rounded-3xl border border-white/10 bg-base-200 p-7">
		{#if approved}
			<Check class="mb-5 size-10 text-success" />
			<h1 class="text-3xl font-semibold">Player connected</h1>
			<p class="mt-4 text-base-content/70">Return to SongArr Player to start listening.</p>
		{:else}
			<Headphones class="mb-5 size-10 text-primary" />
			<h1 class="text-3xl font-semibold">Connect your player</h1>
			{#if valid}
				<p class="mt-3 text-base-content/70">
					Check that this code matches the one shown in your SongArr Player.
				</p>
				<p class="my-4 font-mono text-2xl tracking-widest">{code}</p>
				<p class="my-4 break-all text-sm text-base-content/70">
					Signed in as {authStore.user?.email || authStore.user?.display_name}
				</p>
				<button type="button" class="btn btn-primary w-full" disabled={busy} onclick={approve}>
					Allow player sign-in
				</button>
				{#if error}<p class="mt-4 text-error" role="alert">{error}</p>{/if}
			{:else}
				<p class="mt-4 text-base-content/70">Open the sign-in link from your SongArr Player.</p>
			{/if}
		{/if}
	</section>
</main>
