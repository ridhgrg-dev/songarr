import { redirect } from '@sveltejs/kit';
import { clientMode } from '$lib/utils/playerClient';
import type { PageLoad } from './$types';

export const load: PageLoad = ({ url }) => {
	if (clientMode(url) === 'web') {
		redirect(302, '/');
	}
};
