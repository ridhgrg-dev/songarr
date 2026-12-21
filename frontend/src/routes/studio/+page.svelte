<script lang="ts">
	import PlexampStudio from '$lib/components/PlexampStudio.svelte';
	import { Sparkles } from 'lucide-svelte';
</script>

<svelte:head>
	<title>Sonic Studio - SongArr</title>
</svelte:head>

<div class="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8 space-y-6">
	<div class="flex items-center gap-3">
		<div
			class="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/15 border border-primary/25 text-primary"
		>
			<Sparkles class="h-5 w-5" />
		</div>
		<div>
			<h1 class="font-display text-2xl sm:text-3xl font-extrabold tracking-tight">Sonic Studio</h1>
			<p class="text-xs sm:text-sm text-base-content/65">
				Stations, Sonic Adventure, Mix Builder, Smart Playlists, Aural Fixations, and Offline
				Downloads
			</p>
		</div>
	</div>

	<PlexampStudio />
</div>
