import { json } from '@sveltejs/kit';
import { moderateProfile, profileModerationStatus } from '$lib/server/profiles.js';
import { requireAdmin } from '$lib/server/guards.js';
import { jsonError, readJson } from '$lib/server/respond.js';

// PATCH /api/admin/members/{id} { status: 'pending' | 'approved' | 'rejected' }
export async function PATCH({ params, locals, request }) {
	try {
		requireAdmin(locals);
		const body = await readJson(request);
		const profile = await moderateProfile(params.id, body.status);
		return json({ profile_id: profile.$id, status: profileModerationStatus(profile) });
	} catch (err) {
		return jsonError(err);
	}
}
