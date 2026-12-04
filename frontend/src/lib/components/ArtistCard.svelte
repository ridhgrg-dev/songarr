<script lang="ts">
	import type { Artist } from '$lib/types';
	import { artistHref } from '$lib/utils/entityRoutes';
	import ArtistImage from './ArtistImage.svelte';
	import ArtistCardDownloadButton from './ArtistCardDownloadButton.svelte';

	interface Props {
		artist: Artist;
	}

	let { artist }: Props = $props();
</script>

<a
	href={artistHref(artist.musicbrainz_id)}
	class="card bg-base-200/80 border border-white/[0.06] rounded-2xl overflow-hidden w-full shadow-sm shrink-0 transition-all duration-200 hover:-translate-y-1 hover:border-primary/30 hover:shadow-[0_12px_28px_rgba(56,189,248,0.14)] group relative"
	aria-label="Open {artist.title}"
>
	<ArtistCardDownloadButton artistName={artist.title} artistMbid={artist.musicbrainz_id} />
	<figure class="aspect-square p-3">
		<ArtistImage
			mbid={artist.musicbrainz_id}
			alt={artist.title}
			size="full"
			remoteUrl={artist.thumb_url ?? null}
			className="w-full h-full"
		/>
	</figure>

	<div class="card-body p-2 pt-0 items-center text-center">
		<h2 class="card-title text-xs line-clamp-1 min-h-[1.25rem]">{artist.title}</h2>
	</div>
</a>
