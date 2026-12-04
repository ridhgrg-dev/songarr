import { api } from '$lib/api/client';
import { API, CACHE_TTL } from '$lib/constants';
import type { MusicSource } from '$lib/stores/musicSource';
import type { HomeResponse } from '$lib/types';
import { createQuery, keepPreviousData } from '@tanstack/svelte-query';
import type { Getter } from 'runed';
import { HomeQueryKeyFactory } from './HomeQueryKeyFactory';

export const getHomeQuery = (
	getSource: Getter<MusicSource>,
	isEnabled: Getter<boolean> = () => true
) =>
	createQuery(() => ({
		enabled: isEnabled(),
		staleTime: CACHE_TTL.HOME,
		gcTime: 1000 * 60 * 30,
		refetchOnWindowFocus: false,
		refetchOnReconnect: false,
		placeholderData: keepPreviousData,
		queryKey: HomeQueryKeyFactory.home(getSource()),
		queryFn: ({ signal }) =>
			api.global.get<HomeResponse>(API.home(getSource()), {
				signal
			})
	}));
