<script lang="ts">
	import { api, ApiError } from '$lib/api/client';
	import type { SongSearchResult } from '$lib/types';
	import { Check, Download, ListPlus, Loader2, Music, Search, X } from 'lucide-svelte';

	interface Props {
		open: boolean;
		onclose: () => void;
		oncomplete?: (requestedCount: number) => void;
	}

	let { open = $bindable(), onclose, oncomplete }: Props = $props();

	type MatchedRow = {
		raw: string;
		song: SongSearchResult | null;
		selected: boolean;
		status: 'idle' | 'requesting' | 'requested' | 'error';
		error?: string;
	};

	let rawInput = $state('');
	let searching = $state(false);
	let requestingAll = $state(false);
	let searchProgress = $state(0);
	let searchTotal = $state(0);
	let rows = $state<MatchedRow[]>([]);

	const selectableCount = $derived(
		rows.filter(
			(r) => r.selected && r.song && !r.song.in_library && !r.song.requested && r.status === 'idle'
		).length
	);

	function parseLines(input: string): string[] {
		return input
			.split('\n')
			.map((l) => l.replace(/^\s*\d+[.)\-\s]+/, '').trim())
			.filter((l) => l.length >= 2)
			.slice(0, 25);
	}

	async function handleFindMatches() {
		const lines = parseLines(rawInput);
		if (lines.length === 0 || searching) return;
		searching = true;
		searchProgress = 0;
		searchTotal = lines.length;
		rows = [];

		const found: MatchedRow[] = [];
		for (const line of lines) {
			try {
				const res = await api.get<{ results?: SongSearchResult[] }>(
					`/api/v1/search/songs?q=${encodeURIComponent(line)}&limit=1`
				);
				const top = res.results?.[0] ?? null;
				found.push({
					raw: line,
					song: top,
					selected: Boolean(top && !top.in_library && !top.requested && top.request_mbid),
					status: 'idle'
				});
			} catch {
				found.push({ raw: line, song: null, selected: false, status: 'idle' });
			}
			searchProgress++;
			rows = [...found];
		}
		searching = false;
	}

	async function handleRequestSelected() {
		if (requestingAll || selectableCount === 0) return;
		requestingAll = true;
		let requestedCount = 0;

		for (let i = 0; i < rows.length; i++) {
			const row = rows[i];
			if (!row.selected || !row.song || !row.song.request_mbid || row.status !== 'idle') continue;
			rows[i] = { ...row, status: 'requesting' };
			try {
				await api.post('/api/v1/requests/song', {
					recording_mbid: row.song.recording_mbid,
					song_title: row.song.title,
					artist: row.song.artist ?? undefined,
					artist_mbid: row.song.artist_mbid ?? undefined,
					release_group_id: row.song.request_mbid,
					release_title: row.song.request_release_title ?? row.song.album_title ?? row.song.title,
					release_type:
						row.song.request_release_type ?? (row.song.is_single_release ? 'Single' : 'Album'),
					year: row.song.year ?? undefined
				});
				rows[i] = { ...rows[i], status: 'requested', selected: false };
				requestedCount++;
			} catch (err) {
				rows[i] = {
					...rows[i],
					status: 'error',
					error: err instanceof ApiError ? err.message : 'Request failed'
				};
			}
		}

		requestingAll = false;
		if (requestedCount > 0) {
			oncomplete?.(requestedCount);
		}
	}

	function handleReset() {
		rows = [];
		rawInput = '';
		searchProgress = 0;
		searchTotal = 0;
	}
</script>

{#if open}
	<dialog class="modal modal-open z-70">
		<div
			class="modal-box max-w-2xl bg-base-200/95 backdrop-blur-xl border border-white/10 rounded-2xl shadow-2xl p-5 sm:p-6"
		>
			<div class="flex items-start justify-between gap-3 mb-4">
				<div class="flex items-center gap-3">
					<div
						class="flex h-10 w-10 items-center justify-center rounded-xl bg-accent/15 border border-accent/25"
					>
						<ListPlus class="h-5 w-5 text-accent" />
					</div>
					<div>
						<h3 class="text-lg font-extrabold tracking-tight">Bulk Tracklist Request</h3>
						<p class="text-xs text-base-content/60">
							Paste up to 25 songs (one per line, e.g. <code>Artist - Song</code>) to match and
							queue in one click.
						</p>
					</div>
				</div>
				<button
					type="button"
					class="btn btn-ghost btn-sm btn-circle"
					onclick={onclose}
					aria-label="Close"
				>
					<X class="h-4 w-4" />
				</button>
			</div>

			{#if rows.length === 0}
				<textarea
					bind:value={rawInput}
					rows={7}
					class="textarea textarea-bordered w-full bg-base-100/80 border-white/10 rounded-xl text-sm font-mono focus:border-accent/50"
					placeholder="Jamie Miller - Babydoll&#10;Pink Sweat$ - At My Worst&#10;Ella Langley - Choosin' Texas"
				></textarea>

				<div class="mt-4 flex items-center justify-between gap-2">
					<span class="text-xs text-base-content/50">
						{parseLines(rawInput).length} track{parseLines(rawInput).length === 1 ? '' : 's'} detected
					</span>
					<button
						type="button"
						class="btn btn-accent btn-sm rounded-full px-5 gap-1.5 font-semibold"
						disabled={searching || parseLines(rawInput).length === 0}
						onclick={handleFindMatches}
					>
						{#if searching}
							<Loader2 class="h-4 w-4 animate-spin" />
							Matching {searchProgress}/{searchTotal}...
						{:else}
							<Search class="h-4 w-4" />
							Find Matches
						{/if}
					</button>
				</div>
			{:else}
				<div class="max-h-80 overflow-y-auto space-y-2 pr-1">
					{#each rows as row, i (row.raw + i)}
						<div
							class="flex items-center gap-3 rounded-xl bg-base-100/70 border border-white/[0.06] px-3 py-2.5"
						>
							<input
								type="checkbox"
								class="checkbox checkbox-accent checkbox-sm"
								bind:checked={row.selected}
								disabled={!row.song ||
									row.song.in_library ||
									row.song.requested ||
									row.status !== 'idle'}
							/>
							<div class="min-w-0 flex-1">
								{#if row.song}
									<div class="flex items-center gap-2">
										<span class="font-semibold text-sm truncate">{row.song.title}</span>
										{#if row.song.is_single_release}
											<span class="badge badge-accent badge-xs">Single</span>
										{/if}
									</div>
									<p class="text-xs text-base-content/60 truncate">
										{row.song.artist || 'Unknown'}
										{#if row.song.year}· {row.song.year}{/if}
									</p>
								{:else}
									<div class="text-sm text-base-content/50 truncate">{row.raw}</div>
									<p class="text-xs text-warning/80">No MusicBrainz match found</p>
								{/if}
								{#if row.error}
									<p class="text-xs text-error">{row.error}</p>
								{/if}
							</div>
							<div class="shrink-0">
								{#if row.status === 'requesting'}
									<span class="loading loading-spinner loading-xs text-accent"></span>
								{:else if row.status === 'requested'}
									<span class="badge badge-success badge-sm gap-1">
										<Check class="h-3 w-3" /> Queued
									</span>
								{:else if row.song?.in_library}
									<span class="badge badge-success badge-sm">In Library</span>
								{:else if row.song?.requested}
									<span class="badge badge-info badge-sm">Requested</span>
								{:else if !row.song}
									<Music class="h-4 w-4 text-base-content/25" />
								{/if}
							</div>
						</div>
					{/each}
				</div>

				<div class="mt-4 flex items-center justify-between gap-2 flex-wrap">
					<button type="button" class="btn btn-ghost btn-sm rounded-full" onclick={handleReset}>
						Edit List
					</button>
					<div class="flex items-center gap-2">
						<button type="button" class="btn btn-ghost btn-sm rounded-full" onclick={onclose}>
							Close
						</button>
						<button
							type="button"
							class="btn btn-accent btn-sm rounded-full px-5 gap-1.5 font-semibold"
							disabled={requestingAll || selectableCount === 0}
							onclick={handleRequestSelected}
						>
							{#if requestingAll}
								<Loader2 class="h-4 w-4 animate-spin" />
								Queueing...
							{:else}
								<Download class="h-4 w-4" />
								Request Selected ({selectableCount})
							{/if}
						</button>
					</div>
				</div>
			{/if}
		</div>
		<form method="dialog" class="modal-backdrop">
			<button onclick={onclose}>close</button>
		</form>
	</dialog>
{/if}
