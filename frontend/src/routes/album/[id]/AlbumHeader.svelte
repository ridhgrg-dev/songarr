<script lang="ts">
	import type { AlbumBasicInfo, AlbumTracksInfo } from '$lib/types';
	import { getApiUrl } from '$lib/api/api-utils';
	import { colors } from '$lib/colors';
	import AlbumImage from '$lib/components/AlbumImage.svelte';
	import HeroBackdrop from '$lib/components/HeroBackdrop.svelte';
	import { formatTotalDuration } from '$lib/utils/formatting';
	import { Check, Trash2, Clock, Plus, RefreshCw, Bookmark } from 'lucide-svelte';

	interface Props {
		album: AlbumBasicInfo;
		tracksInfo: AlbumTracksInfo | null;
		loadingTracks: boolean;
		inLibrary: boolean;
		isRequested: boolean;
		albumMonitored: boolean;
		requesting: boolean;
		refreshing: boolean;
		pollingForSources: boolean;
		lidarrConfigured: boolean;
		monitorToggleLoading?: boolean;

		artistMonitored?: boolean;
		artistInLidarr?: boolean;
		onrequest: (opts?: { monitorArtist?: boolean; autoDownloadArtist?: boolean }) => void;
		ondelete: () => void;
		onrefresh: () => void;
		onartistclick: () => void;
		ontogglemonitored: (monitored: boolean) => void;
	}

	let {
		album,
		tracksInfo,
		loadingTracks,
		inLibrary,
		isRequested,
		albumMonitored,
		requesting,
		refreshing,
		pollingForSources,
		lidarrConfigured,
		monitorToggleLoading = false,
		artistMonitored = false,
		artistInLidarr = false,
		onrequest,
		ondelete,
		onrefresh,
		onartistclick,
		ontogglemonitored
	}: Props = $props();

	let monitorArtist = $state(false);
	let autoDownloadArtist = $state(false);

	// Reset checkboxes when navigating between albums
	$effect(() => {
		void album.musicbrainz_id;
		monitorArtist = false;
		autoDownloadArtist = false;
	});

	let backdropUrl = $derived(
		album.cover_url ||
			album.album_thumb_url ||
			(album.musicbrainz_id
				? getApiUrl(`/api/v1/covers/release-group/${album.musicbrainz_id}?size=250`)
				: null)
	);

	const showMonitorToggle = $derived(lidarrConfigured && artistInLidarr);
</script>

<div
	class="album-hero group relative overflow-hidden rounded-2xl bg-[#14141a] border border-white/[0.06] transition-all duration-500"
>
	<HeroBackdrop
		imageUrl={backdropUrl}
		opacity={0.22}
		hoverOpacity={0.28}
		blur={16}
		hoverBlur={12}
		position="full"
	/>
	<div
		class="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/20 via-[#0d0d11]/55 to-[#0d0d11]/95"
		aria-hidden="true"
	></div>

	<div
		class="relative z-10 flex flex-col md:flex-row items-center md:items-end gap-6 lg:gap-8 p-5 sm:p-6 lg:p-8 text-center md:text-left"
	>
		{#if (inLibrary || isRequested || albumMonitored) && lidarrConfigured}
			<button
				class="absolute top-3 right-3 btn btn-sm btn-ghost btn-circle z-20 text-white/60 hover:text-white"
				onclick={onrefresh}
				disabled={refreshing}
				title="Refresh album status"
			>
				<RefreshCw class="h-4 w-4 {refreshing ? 'animate-spin' : ''}" />
			</button>
		{/if}
		<div class="w-52 sm:w-60 md:w-52 lg:w-60 xl:w-68 shrink-0">
			<AlbumImage
				mbid={album.musicbrainz_id}
				customUrl={album.cover_url}
				remoteUrl={album.album_thumb_url ?? null}
				alt={album.title}
				size="hero"
				lazy={false}
				rounded="lg"
				className="w-full aspect-square shadow-2xl ring-1 ring-white/15"
			/>
		</div>

		<div
			class="flex-1 flex flex-col items-center md:items-start lg:justify-end space-y-2.5 min-w-0"
		>
			<span class="text-[11px] font-bold uppercase tracking-[0.16em] text-white/50">
				{album.type || 'Album'}
			</span>

			<h1
				class="font-display text-2xl sm:text-3xl lg:text-4xl xl:text-5xl font-extrabold tracking-tight leading-tight text-white"
			>
				{album.title}
			</h1>

			{#if album.disambiguation}
				<p class="text-sm text-white/55 italic">({album.disambiguation})</p>
			{/if}

			<div class="flex flex-wrap items-center justify-center md:justify-start gap-2 text-sm">
				<button
					onclick={onartistclick}
					class="font-bold hover:underline cursor-pointer"
					style="color: rgb(var(--plexamp-accent));"
				>
					{album.artist_name}
				</button>

				{#if album.year}
					<span class="text-white/40">·</span>
					<span class="text-white/70">{album.year}</span>
				{/if}

				{#if tracksInfo && tracksInfo.total_tracks > 0}
					<span class="text-white/40">·</span>
					<span class="text-white/70"
						>{tracksInfo.total_tracks} {tracksInfo.total_tracks === 1 ? 'track' : 'tracks'}</span
					>
				{:else if loadingTracks}
					<span class="text-white/40">·</span>
					<span class="skeleton w-16 h-4 inline-block"></span>
				{/if}

				{#if tracksInfo?.total_length}
					<span class="text-white/40">·</span>
					<span class="text-white/70">{formatTotalDuration(tracksInfo.total_length)}</span>
				{/if}
			</div>

			<div
				class="flex flex-wrap justify-center md:justify-start gap-x-4 gap-y-1 text-xs text-white/50"
			>
				{#if tracksInfo?.label}
					<div>
						<span class="font-semibold text-white/65">Label:</span>
						{tracksInfo.label}
					</div>
				{/if}
				{#if tracksInfo?.country}
					<div>
						<span class="font-semibold text-white/65">Country:</span>
						{tracksInfo.country}
					</div>
				{/if}
				{#if tracksInfo?.barcode}
					<div>
						<span class="font-semibold text-white/65">Barcode:</span>
						{tracksInfo.barcode}
					</div>
				{/if}
			</div>

			{#if lidarrConfigured}
				<div class="pt-3 flex flex-wrap items-center justify-center md:justify-start gap-3">
					{#if inLibrary}
						<div
							class="badge badge-lg gap-1.5 border-0 font-semibold"
							style="background-color: {colors.primary}; color: {colors.secondary};"
						>
							<Check class="h-4 w-4" />
							In Library
						</div>
						{#if pollingForSources}
							<div class="badge badge-lg badge-ghost gap-2 animate-pulse">
								<span class="loading loading-spinner loading-xs"></span>
								Checking for sources…
							</div>
						{/if}
						<button
							class="btn btn-sm btn-ghost rounded-full border border-white/12 text-error hover:bg-error/10 gap-1"
							onclick={ondelete}
						>
							<Trash2 class="h-3.5 w-3.5" />
							Remove
						</button>
					{:else if isRequested}
						<div class="badge badge-lg badge-warning gap-1.5">
							<Clock class="h-4 w-4" />
							Requested
						</div>
						<button
							class="btn btn-sm btn-ghost rounded-full border border-white/12 text-error hover:bg-error/10 gap-1"
							onclick={ondelete}
						>
							<Trash2 class="h-3.5 w-3.5" />
							Remove
						</button>
					{:else}
						<div class="flex flex-col items-center md:items-start gap-2.5">
							<button
								class="btn btn-primary btn-md rounded-full px-7 gap-2 font-bold"
								onclick={() => onrequest({ monitorArtist, autoDownloadArtist })}
								disabled={requesting}
							>
								{#if requesting}
									<span class="loading loading-spinner loading-sm"></span>
									Requesting...
								{:else}
									<Plus class="h-5 w-5" />
									Add to Library
								{/if}
							</button>
							{#if !artistMonitored}
								<label class="label cursor-pointer gap-2 justify-start py-0">
									<input
										type="checkbox"
										bind:checked={monitorArtist}
										class="checkbox checkbox-sm checkbox-primary"
									/>
									<span class="text-xs text-white/65">Monitor this artist</span>
								</label>
								{#if monitorArtist}
									<label class="label cursor-pointer gap-2 justify-start pl-6 py-0">
										<input
											type="checkbox"
											bind:checked={autoDownloadArtist}
											class="checkbox checkbox-sm checkbox-primary"
										/>
										<span class="text-xs text-white/65">Download new releases</span>
									</label>
								{/if}
							{/if}
						</div>
					{/if}
				</div>
			{/if}

			{#if showMonitorToggle}
				<label class="flex items-center gap-2 pt-2 cursor-pointer">
					<Bookmark class="h-4 w-4 text-base-content/70" />
					<span class="text-sm text-base-content/70">Monitor</span>
					{#if monitorToggleLoading}
						<span class="loading loading-spinner loading-xs"></span>
					{:else}
						<input
							type="checkbox"
							checked={albumMonitored}
							onchange={() => ontogglemonitored(!albumMonitored)}
							class="toggle toggle-sm toggle-accent"
						/>
					{/if}
				</label>
			{/if}
		</div>
	</div>
</div>

<style>
	.album-hero {
		--hero-glow-color: var(--brand-hero);
		border: 1px solid rgb(var(--brand-hero) / 0.06);
		animation: hero-glow 4s ease-in-out infinite;
	}
	.album-hero:hover {
		border-color: rgb(var(--brand-hero) / 0.15);
	}
	@media (prefers-reduced-motion: reduce) {
		.album-hero {
			animation: none;
		}
	}
</style>
