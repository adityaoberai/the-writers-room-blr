/** Public member-profile aggregation, shared by the page load and /api/members/{id}. */
import {
	getProfileById,
	serializeProfile,
	getAuthorsForUserIds,
	isProfileListed,
	isPublicApprovedProfile
} from './profiles.js';
import { listPublicSubmissionsByUser, serializeSubmission } from './submissions.js';
import { withSubmissionPreviewImages } from './link-preview.js';
import { getEarnedBadges } from './rewards.js';
import { getAppUser } from './users.js';

/**
 * Returns the public view of a member, or `{ found:false }` / `{ visible:false }`.
 * Owners and admins can always view; everyone else needs the profile to be
 * public, approved by an admin, and backed by at least one approved piece.
 */
export async function getMemberPublicData(profileId, { viewerId = null, isAdmin = false } = {}) {
	const profile = await getProfileById(profileId);
	if (!profile) return { found: false };

	const isOwner = viewerId && profile.user_id === viewerId;
	const canPreview = isOwner || isAdmin;
	const hidden = { found: true, visible: false, profile: { display_name: profile.display_name } };
	if (!canPreview && !isPublicApprovedProfile(profile)) return hidden;

	const subs = await listPublicSubmissionsByUser(profile.user_id);
	const surfaced = isProfileListed(profile, subs.length > 0);
	if (!canPreview && !surfaced) return hidden;

	const [badges, appUser] = await Promise.all([
		getEarnedBadges(profile.user_id),
		getAppUser(profile.user_id)
	]);
	const authors = await getAuthorsForUserIds([profile.user_id]);
	const submissions = await withSubmissionPreviewImages(
		subs.map((s) => serializeSubmission(s, { author: authors[profile.user_id] ?? null }))
	);

	return {
		found: true,
		visible: true,
		listed: surfaced,
		// Admins run the room, so they read as organizers on the public record.
		profile: {
			...serializeProfile(profile, { listed: surfaced }),
			role: appUser?.role === 'admin' ? 'Organizer' : 'Member'
		},
		submissions,
		badges
	};
}
