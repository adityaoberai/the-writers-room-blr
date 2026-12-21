import { json, error } from '@sveltejs/kit';
import { getMemberPublicData } from '$lib/server/member.js';
import {
	getProfileById,
	updateProfile,
	isPublicApprovedProfile,
	serializeProfile
} from '$lib/server/profiles.js';
import { countVisibleSubmissionsByUser } from '$lib/server/submissions.js';
import { requireUser } from '$lib/server/guards.js';
import { recomputeBadges } from '$lib/server/rewards.js';
import { jsonError, readJson } from '$lib/server/respond.js';

// GET /api/members/{id} -> { profile, submissions, badges }
export async function GET({ params, locals }) {
	try {
		const data = await getMemberPublicData(params.id, {
			viewerId: locals.user?.$id ?? null,
			isAdmin: !!locals.isAdmin
		});
		if (!data.found || !data.visible) throw error(404, 'Member not found.');
		return json({
			profile: data.profile,
			submissions: data.submissions,
			badges: data.badges
		});
	} catch (err) {
		return jsonError(err);
	}
}

// PATCH /api/members/{id} { bio, genres, links, photo_url, is_public } -> { profile }
export async function PATCH({ params, locals, request }) {
	try {
		requireUser(locals);
		const profile = await getProfileById(params.id);
		if (!profile) throw error(404, 'Profile not found.');
		if (profile.user_id !== locals.user.$id)
			throw error(403, 'You can only edit your own profile.');

		const body = await readJson(request);
		const updated = await updateProfile(locals.user.$id, body);
		await recomputeBadges(locals.user.$id);
		const listed =
			isPublicApprovedProfile(updated) &&
			(await countVisibleSubmissionsByUser(updated.user_id)) > 0;
		return json({ profile: serializeProfile(updated, { listed }) });
	} catch (err) {
		return jsonError(err);
	}
}
