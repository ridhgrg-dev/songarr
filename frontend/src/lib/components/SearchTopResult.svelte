<script lang="ts">
	import type { Artist, Album } from '$lib/types';
	import { artistHref, albumHref } from '$lib/utils/entityRoutes';
	import HeroBackdrop from './HeroBackdrop.svelte';
	import ArtistImage from './ArtistImage.svelte';
	import { ArrowRight, Check, Clock, Disc3 } from 'lucide-svelte';

	interface Props {
		artist?: Artist | null;
		album?: Album | null;
	}

	let { artist = null, album = null }: Props = $props();

	let imageUrl = $derived.by(() => {
		if (artist) {
			return artist.banner_url || artist.fanart_url || artist.thumb_url || null;
		}
		if (album) {
			return album.cover_url || album.album_thumb_url || null;
		}
		return null;
	});

	let href = $derived.by(() => {
		if (artist) return artistHref(artist.musicbrainz_id);
		if (album) return albumHref(album.musicbrainz_id);
		return '#';
	});

	let title = $derived(artist?.title ?? album?.title ?? '');
	let subtitle = $derived.by(() => {
		if (artist) {
			return artist.disambiguation || artist.type_info || 'Artist';
		}
		if (album) {
			const parts: string[] = [];
			if (album.artist) parts.push(album.artist);
			if (album.year) parts.push(String(album.year));
			return parts.join(' · ') || 'Album';
		}
		return '';
	});

	let resultType = $derived(artist ? 'artist' : 'album');
</script>

<a
	{href}
	class="group relative flex items-end gap-4 overflow-hidden rounded-2xl border border-white/[0.08] hover:border-primary/35 p-4 sm:p-5 min-h-30 sm:min-h-34 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_12px_32px_rgba(56,189,248,0.12)]"
	style="--hero-glow-color: var(--brand-hero);"
>
	<div class="absolute inset-0 bg-base-200/90"></div>
	<HeroBackdrop
		{imageUrl}
		opacity={0.22}
		hoverOpacity={0.32}
		blur={2}
		hoverBlur={1}
		position="full"
	/>
	<div
		class="absolute inset-0 bg-linear-to-r from-base-100/85 via-base-100/45 to-transparent pointer-events-none"
	></div>

	<div class="relative z-10 flex items-center gap-4 sm:gap-5 w-full">
		{#if resultType === 'artist' && artist}
			<div class="shrink-0">
				<ArtistImage
					mbid={artist.musicbrainz_id}
					alt={artist.title}
					size="lg"
					remoteUrl={artist.thumb_url ?? null}
				/>
			</div>
		{:else if album}
			<div
				class="shrink-0 w-16 h-16 sm:w-20 sm:h-20 rounded-xl overflow-hidden shadow-lg ring-1 ring-white/10"
			>
				{#if album.cover_url}
					<img src={album.cover_url} alt={album.title} class="w-full h-full object-cover" />
				{:else}
					<div class="w-full h-full bg-base-300 flex items-center justify-center">
						<Disc3 class="h-8 w-8 text-base-content/25" />
					</div>
				{/if}
			</div>
		{/if}

		<div class="flex-1 min-w-0">
			<div class="flex items-center gap-2 mb-1">
				<span
					class="inline-flex items-center rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-primary"
				>
					Top {resultType}
				</span>
				{#if album?.in_library}
					<span class="badge badge-success badge-xs gap-0.5 font-medium">
						<Check class="h-2.5 w-2.5" /> In Library
					</span>
				{:else if album?.requested}
					<span class="badge badge-info badge-xs gap-0.5 font-medium">
						<Clock class="h-2.5 w-2.5" /> Requested
					</span>
				{/if}
			</div>
			<h3 class="text-lg sm:text-xl font-bold tracking-tight line-clamp-1">{title}</h3>
			{#if subtitle}
				<p class="text-sm text-base-content/65 line-clamp-1 mt-0.5">{subtitle}</p>
			{/if}
		</div>

		<div
			class="shrink-0 flex h-9 w-9 items-center justify-center rounded-full bg-base-100/50 border border-white/10 opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:border-primary/40 transition-all"
		>
			<ArrowRight class="h-4 w-4 text-primary" />
		</div>
	</div>
</a>
