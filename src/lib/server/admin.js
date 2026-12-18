/** Admin dashboard aggregation, shared by /admin and /api/admin/dashboard. */
import { countRows, listAllRows, Query } from './data.js';
import { TABLES } from '$lib/constants.js';
import { submissionCounts, listRecentSubmissions, serializeSubmission } from './submissions.js';
import { listProfilesForModeration, getAuthorsForUserIds } from './profiles.js';
import { listAllFeedback, serializeFeedback } from './feedback.js';

export async function getDashboardData(profiles = listProfilesForModeration()) {
	const [
		usersTotal,
		active,
		suspended,
		profilesTotal,
		featured,
		subCounts,
		moderationProfiles,
		recentSubs,
		badgesEarned,
		allUsers,
		feedbackRows
	] = await Promise.all([
		countRows(TABLES.users),
		countRows(TABLES.users, [Query.equal('status', 'active')]),
		countRows(TABLES.users, [Query.equal('status', 'suspended')]),
		countRows(TABLES.profiles),
		countRows(TABLES.profiles, [Query.equal('is_featured', true)]),
		submissionCounts(),
		profiles,
		listRecentSubmissions(100),
		countRows(TABLES.userBadges),
		listAllRows(TABLES.users),
		listAllFeedback()
	]);

	// Admin authority is derived from the Auth `admin` label; the `users.role`
	// column mirrors it and is enough for the dashboard display.
	const roleByUser = new Map(allUsers.map((u) => [u.$id, u.role]));
	// Keep profiles awaiting review at the top, newest first.
	const members = moderationProfiles
		.map((m) => ({
			...m,
			is_admin: roleByUser.get(m.user_id) === 'admin'
		}))
		.sort((a, b) => {
			const aPending = a.moderation_status === 'pending';
			const bPending = b.moderation_status === 'pending';
			if (aPending !== bPending) return aPending ? -1 : 1;
			return (b.created_at ?? '').localeCompare(a.created_at ?? '');
		});
	const listedCount = members.filter((m) => m.listed).length;
	const pendingCount = members.filter((m) => m.moderation_status === 'pending').length;

	const authors = await getAuthorsForUserIds([
		...recentSubs.map((s) => s.user_id),
		...feedbackRows.map((f) => f.user_id)
	]);
	const feedback = feedbackRows.map((f) =>
		serializeFeedback(f, { author: authors[f.user_id] ?? null })
	);

	return {
		memberCounts: {
			total: usersTotal,
			active,
			suspended,
			profiles: profilesTotal,
			listed: listedCount,
			featured
		},
		submissionCounts: subCounts,
		queues: {
			members,
			pending: pendingCount,
			submissions: recentSubs.map((s) =>
				serializeSubmission(s, { author: authors[s.user_id] ?? null })
			),
			feedback
		},
		feedbackCounts: {
			total: feedback.length,
			new: feedback.filter((f) => f.status === 'new').length
		},
		rewardStats: {
			badges_awarded: badgesEarned
		}
	};
}
