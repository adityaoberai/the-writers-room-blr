import { json } from '@sveltejs/kit';
import { moderateProfile } from '$lib/server/profiles.js';
import { requireAdmin } from '$lib/server/guards.js';
import { jsonError, readJson } from '$lib/server/respond.js';

// POST /api/admin/members/{id}/approve { listed?: bool, approved?: bool } -> { profile_id, listed }
// The legacy `listed` flag records approval. Public listing also requires approved writing.
export async function POST({ params, locals, request }) {
	try {
		requireAdmin(locals);
		const body = await readJson(request);
		const listed = body.listed ?? body.approved;
		const shouldList = listed !== false;
		await moderateProfile(params.id, shouldList ? 'approved' : 'pending');
		return json({ profile_id: params.id, listed: shouldList });
	} catch (err) {
		return jsonError(err);
	}
}
