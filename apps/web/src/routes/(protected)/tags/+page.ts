import type { PageLoad } from './$types';
import { getTags } from '$lib/services/tag-service';
import { getTagCategories } from '$lib/services/tag-category-service';
import { error } from '@sveltejs/kit';
import { classifyPageFailure } from '$lib/services/auth-guard';

export const load: PageLoad = async ({ fetch }) => {
	const [tagsRes, categoriesRes] = await Promise.all([getTags(fetch), getTagCategories(fetch)]);

	if (!tagsRes.data) {
		error(...classifyPageFailure(tagsRes.status, tagsRes.error ?? 'Failed to load tags'));
	}
	if (!categoriesRes.data) {
		error(
			...classifyPageFailure(categoriesRes.status, categoriesRes.error ?? 'Failed to load tags'),
		);
	}

	return { tags: tagsRes.data, categories: categoriesRes.data };
};
