<script lang="ts">
	import { tick } from 'svelte';
	import { fly } from 'svelte/transition';
	import { playerStore } from '$lib/stores/player.svelte';
	import { playbackToast } from '$lib/stores/playbackToast.svelte';
	import { getCoverUrl } from '$lib/utils/errorHandling';
	import {
		X,
		GripVertical,
		ListMusic,
		ListPlus,
		Disc3,
		Shuffle,
		Repeat,
		Repeat1,
		Infinity as InfinityIcon,
		Plus,
		Trash2
	} from 'lucide-svelte';
	import { openGlobalPlaylistModal } from '$lib/components/AddToPlaylistModal.svelte';
	import JellyfinIcon from '$lib/components/JellyfinIcon.svelte';
	import LocalFilesIcon from '$lib/components/LocalFilesIcon.svelte';
	import NavidromeIcon from '$lib/components/NavidromeIcon.svelte';
	import PlexIcon from '$lib/components/PlexIcon.svelte';
	import NowPlayingIndicator from '$lib/components/NowPlayingIndicator.svelte';

	interface Props {
		open: boolean;
		onclose: () => void;
	}

	let { open = $bindable(), onclose }: Props = $props();

	let dragOverIndex = $state<number | null>(null);
	let dragSourceIndex = $state<number | null>(null);
	let drawer = $state<HTMLDialogElement>();
	let closeButton = $state<HTMLButtonElement>();
	let currentTrackEl: HTMLElement | null = null;

	function trackCurrentEl(node: HTMLElement, isCurrent: boolean) {
		if (isCurrent) currentTrackEl = node;
		return {
			update(isCurrent: boolean) {
				if (isCurrent) currentTrackEl = node;
			},
			destroy() {
				if (currentTrackEl === node) currentTrackEl = null;
			}
		};
	}

	function handleClose() {
		open = false;
		onclose();
	}

	function handleBackdropPress(event: PointerEvent) {
		if (!drawer || event.target !== drawer) return;
		const bounds = drawer.getBoundingClientRect();
		if (
			event.clientX < bounds.left ||
			event.clientX >= bounds.right ||
			event.clientY < bounds.top ||
			event.clientY >= bounds.bottom
		) {
			handleClose();
		}
	}

	function jumpToTrack(index: number) {
		playerStore.jumpToTrack(index);
	}

	function removeTrack(index: number, e: Event) {
		e.stopPropagation();
		const trackName = queue[index]?.trackName ?? 'Track';
		playerStore.removeFromQueue(index);
		playbackToast.show(`Removed "${trackName}" from queue`, 'info');
	}

	function handleClearQueue() {
		playerStore.clearQueue();
		playbackToast.show('Upcoming queue cleared', 'info');
		handleClose();
	}

	function handleDragStart(e: DragEvent, displayPos: number) {
		if (displayPos <= currentDisplayPosition) {
			e.preventDefault();
			return;
		}
		dragSourceIndex = displayPos;
		if (e.dataTransfer) {
			e.dataTransfer.effectAllowed = 'move';
			e.dataTransfer.setData('text/plain', String(displayPos));
		}
	}

	function handleDragOver(e: DragEvent, displayPos: number) {
		if (
			displayPos <= currentDisplayPosition ||
			dragSourceIndex === null ||
			dragSourceIndex <= currentDisplayPosition
		) {
			return;
		}
		e.preventDefault();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		dragOverIndex = displayPos;
	}

	function handleDragLeave() {
		dragOverIndex = null;
	}

	function handleDrop(e: DragEvent, toDisplayPos: number) {
		e.preventDefault();
		const fromDisplayPos = dragSourceIndex;
		dragOverIndex = null;
		dragSourceIndex = null;
		if (
			toDisplayPos <= currentDisplayPosition ||
			fromDisplayPos === null ||
			fromDisplayPos <= currentDisplayPosition
		) {
			return;
		}
		if (fromDisplayPos !== null && fromDisplayPos !== toDisplayPos) {
			if (playerStore.shuffleEnabled) {
				playerStore.reorderShuffleOrder(fromDisplayPos, toDisplayPos);
			} else {
				playerStore.reorderQueue(displayOrder[fromDisplayPos], displayOrder[toDisplayPos]);
			}
		}
	}

	function handleDragEnd() {
		dragOverIndex = null;
		dragSourceIndex = null;
	}

	function handleItemKeydown(e: KeyboardEvent, displayPosition: number) {
		if (displayPosition <= currentDisplayPosition) return;
		let newPos: number | null = null;
		if (e.key === 'ArrowUp' && displayPosition > currentDisplayPosition + 1) {
			e.preventDefault();
			e.stopPropagation();
			newPos = displayPosition - 1;
		} else if (e.key === 'ArrowDown' && displayPosition < displayOrder.length - 1) {
			e.preventDefault();
			e.stopPropagation();
			newPos = displayPosition + 1;
		}
		if (newPos === null) return;
		if (playerStore.shuffleEnabled) {
			playerStore.reorderShuffleOrder(displayPosition, newPos);
		} else {
			playerStore.reorderQueue(displayOrder[displayPosition], displayOrder[newPos]);
		}
		tick().then(() => {
			const handles = drawer?.querySelectorAll<HTMLElement>('[aria-label="Drag to reorder"]');
			handles?.[newPos!]?.focus();
		});
		playbackToast.show(`Track moved to position ${newPos + 1}`, 'info');
	}

	function formatDuration(seconds?: number): string {
		if (!seconds || isNaN(seconds)) return '';
		const m = Math.floor(seconds / 60);
		const s = Math.floor(seconds % 60);
		return `${m}:${s.toString().padStart(2, '0')}`;
	}

	function scrollToCurrentTrack() {
		if (currentTrackEl) {
			currentTrackEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
		}
	}

	$effect(() => {
		const dialog = drawer;
		if (!open || !dialog || !closeButton) return;
		dialog.showModal();
		closeButton.focus();
		document.body.classList.add('overflow-hidden');
		queueMicrotask(scrollToCurrentTrack);
		return () => {
			dialog.close();
			document.body.classList.remove('overflow-hidden');
		};
	});

	const queue = $derived(playerStore.queue);
	const currentIndex = $derived(playerStore.currentIndex);
	const upcomingCount = $derived(playerStore.upcomingQueueLength);
	const displayOrder = $derived(
		playerStore.shuffleEnabled ? playerStore.shuffleOrder : queue.map((_, i) => i)
	);
	const currentDisplayPosition = $derived.by(() => {
		if (playerStore.shuffleEnabled) {
			const pos = playerStore.shuffleOrder.indexOf(currentIndex);
			return pos >= 0 ? pos : currentIndex;
		}
		return currentIndex;
	});
</script>

{#if open}
	<dialog
		bind:this={drawer}
		class="fixed inset-y-0 right-0 left-auto m-0 h-full max-h-none w-full max-w-md bg-base-200 text-base-content shadow-2xl open:flex flex-col backdrop:bg-black/40 backdrop:backdrop-blur-sm"
		style="padding-top: var(--ms-safe-top); padding-bottom: var(--ms-safe-bottom);"
		aria-label="Playback queue"
		oncancel={(event) => {
			event.preventDefault();
			handleClose();
		}}
		onpointerdown={handleBackdropPress}
		transition:fly={{ x: 400, duration: 200 }}
	>
		<div class="flex items-center justify-between p-4 border-b border-base-content/10">
			<div class="flex items-center gap-2">
				<ListMusic class="h-5 w-5" />
				<h2 class="text-lg font-bold">Queue</h2>
				{#if queue.length > 0}
					<span class="badge badge-sm badge-neutral">{upcomingCount}</span>
				{/if}
			</div>
			<div class="flex items-center gap-1">
				{#if queue.length > 0}
					<button
						type="button"
						class="btn btn-ghost btn-sm btn-circle"
						class:text-accent={playerStore.shuffleEnabled}
						class:opacity-65={!playerStore.shuffleEnabled}
						onclick={() => playerStore.toggleShuffle()}
						aria-label="Toggle shuffle"
					>
						<Shuffle class="h-3.5 w-3.5" />
					</button>
					<button
						type="button"
						class="btn btn-ghost btn-sm btn-circle"
						class:text-accent={playerStore.repeatMode !== 'off'}
						class:opacity-65={playerStore.repeatMode === 'off'}
						onclick={() => playerStore.cycleRepeatMode()}
						aria-label="Cycle repeat mode"
					>
						{#if playerStore.repeatMode === 'one'}
							<Repeat1 class="h-3.5 w-3.5" />
						{:else}
							<Repeat class="h-3.5 w-3.5" />
						{/if}
					</button>
					<button
						class="btn btn-ghost btn-sm btn-circle"
						onclick={() => openGlobalPlaylistModal(queue)}
						aria-label="Save queue to playlist"
						title="Save queue to playlist"
					>
						<ListPlus class="h-3.5 w-3.5" />
					</button>
					<button class="btn btn-ghost btn-sm gap-1 text-error" onclick={handleClearQueue}>
						<Trash2 class="h-3.5 w-3.5" />
						Clear
					</button>
				{/if}
				<button
					bind:this={closeButton}
					class="btn btn-ghost btn-sm btn-circle"
					onclick={handleClose}
					aria-label="Close queue"
				>
					<X class="h-4 w-4" />
				</button>
			</div>
		</div>

		<div class="flex-1 overflow-y-auto">
			{#if queue.length === 0}
				<div class="flex flex-col items-center justify-center h-full gap-3 p-8">
					<ListMusic class="h-12 w-12 opacity-20" />
					<p class="text-sm opacity-70">Queue is empty</p>
					<p class="text-xs opacity-65 text-center">Add tracks from album pages or your library</p>
				</div>
			{:else}
				<div class="flex flex-col" role="group" aria-label="Queue tracks">
					{#each displayOrder as queueIndex, displayPosition (queueIndex)}
						{@const item = queue[queueIndex]}
						{@const isCurrent = queueIndex === currentIndex}
						{@const isPlayed = displayPosition < currentDisplayPosition}
						{@const isReorderable = displayPosition > currentDisplayPosition}
						{@const coverUrl = getCoverUrl(item.coverUrl, item.albumId)}
						{#if displayPosition === currentDisplayPosition + 1}
							<div class="flex items-center gap-2 px-4 py-1.5">
								<span class="text-[0.65rem] font-semibold uppercase tracking-wider opacity-65"
									>Up next</span
								>
								<div class="flex-1 border-t border-base-content/5"></div>
							</div>
						{/if}
						<div
							use:trackCurrentEl={isCurrent}
							role="listitem"
							class="flex items-center gap-2 px-3 py-2 transition-colors group/item
								{isCurrent
								? 'bg-accent/10 border-l-2 border-accent'
								: 'hover:bg-base-300/50 border-l-2 border-transparent'}
								{isPlayed ? 'opacity-65' : ''}
								{dragOverIndex === displayPosition ? 'border-t-2 border-t-accent' : ''}"
							draggable={isReorderable}
							ondragstart={(e) => handleDragStart(e, displayPosition)}
							ondragover={(e) => handleDragOver(e, displayPosition)}
							ondragleave={handleDragLeave}
							ondrop={(e) => handleDrop(e, displayPosition)}
							ondragend={handleDragEnd}
						>
							{#if isReorderable}
								<button
									type="button"
									class="shrink-0 opacity-65 group-hover/item:opacity-85 focus-visible:opacity-100 cursor-grab active:cursor-grabbing transition-opacity bg-transparent border-none p-0"
									aria-label="Drag to reorder"
									onkeydown={(e) => handleItemKeydown(e, displayPosition)}
									onclick={(e) => e.stopPropagation()}
								>
									<GripVertical class="h-4 w-4" />
								</button>
							{:else}
								<div class="shrink-0 w-4 h-4"></div>
							{/if}

							<button
								type="button"
								class="flex flex-1 min-w-0 items-center gap-2 text-left cursor-pointer bg-transparent border-none p-0 rounded"
								onclick={() => jumpToTrack(queueIndex)}
								aria-label="Play {item.trackName || item.albumName} by {item.artistName}"
							>
								<div class="shrink-0 w-10 h-10 rounded overflow-hidden">
									{#if coverUrl}
										<img src={coverUrl} alt={item.albumName} class="w-full h-full object-cover" />
									{:else}
										<div class="w-full h-full bg-base-200 flex items-center justify-center">
											<Disc3 class="h-4 w-4 text-base-content/20" />
										</div>
									{/if}
								</div>

								<div class="flex-1 min-w-0">
									<div class="flex items-center gap-1.5">
										<p class="text-sm font-medium truncate {isCurrent ? 'text-accent' : ''}">
											{item.trackName || item.albumName}
										</p>
										{#if item.queueOrigin === 'autoplay'}
											<span class="badge badge-xs badge-accent badge-outline shrink-0">Auto</span>
										{/if}
									</div>
									<p class="text-xs opacity-70 truncate">{item.artistName}</p>
								</div>

								{#if item.duration}
									<span class="text-xs opacity-65 shrink-0">{formatDuration(item.duration)}</span>
								{/if}

								<div class="shrink-0">
									{#if item.sourceType === 'jellyfin'}
										<span title="Jellyfin" style="color: rgb(var(--brand-jellyfin));">
											<JellyfinIcon class="h-3.5 w-3.5" />
										</span>
									{:else if item.sourceType === 'navidrome'}
										<span title="Navidrome" style="color: rgb(var(--brand-navidrome));">
											<NavidromeIcon class="h-3.5 w-3.5" />
										</span>
									{:else if item.sourceType === 'local'}
										<span title="Local" style="color: rgb(var(--brand-localfiles));">
											<LocalFilesIcon class="h-3.5 w-3.5" />
										</span>
									{:else if item.sourceType === 'youtube'}
										<span class="badge badge-xs badge-ghost">YT</span>
									{:else if item.sourceType === 'plex'}
										<span title="Plex" style="color: rgb(var(--brand-plex));">
											<PlexIcon class="h-3.5 w-3.5" />
										</span>
									{/if}
								</div>
							</button>

							<div class="shrink-0 w-6">
								{#if isCurrent && playerStore.isPlaying}
									<NowPlayingIndicator />
								{:else}
									<button
										type="button"
										class="btn btn-ghost btn-xs btn-circle opacity-70 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/item:opacity-80 focus-visible:opacity-100 transition-opacity"
										onclick={(e) => removeTrack(queueIndex, e)}
										aria-label="Remove from queue"
									>
										<X class="h-3.5 w-3.5" />
									</button>
								{/if}
							</div>
						</div>
					{/each}
				</div>
			{/if}
		</div>

		{#if queue.length > 0}
			<div class="p-3 border-t border-base-content/10 space-y-2">
				{#if playerStore.currentQueueItem?.sourceType !== 'youtube'}
					<div class="flex items-center justify-between gap-2 text-xs">
						<label class="flex cursor-pointer items-center gap-2 min-w-0">
							<input
								type="checkbox"
								class="toggle toggle-accent toggle-xs shrink-0"
								checked={playerStore.autoplayEnabled}
								onchange={() => playerStore.toggleAutoplay()}
							/>
							<span class="flex items-center gap-1 truncate font-medium">
								<InfinityIcon class="h-3.5 w-3.5 shrink-0 text-accent" />
								<span class="truncate">
									{playerStore.autoplayEnabled ? playerStore.autoplayLabel : 'Continuous play off'}
								</span>
							</span>
						</label>
						<button
							type="button"
							class="btn btn-ghost btn-xs gap-1 shrink-0"
							disabled={playerStore.autoplayLoading}
							onclick={() => void playerStore.loadMoreAutoplay()}
						>
							{#if playerStore.autoplayLoading}
								<span class="loading loading-spinner loading-xs"></span>
							{:else}
								<Plus class="h-3 w-3" />
							{/if}
							More
						</button>
					</div>
				{/if}
				<div class="text-xs opacity-65 text-center">
					{upcomingCount} track{upcomingCount === 1 ? '' : 's'} upcoming
				</div>
			</div>
		{/if}
	</dialog>
{/if}
