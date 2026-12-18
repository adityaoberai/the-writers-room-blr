/** Composes the homepage payload shared by the page load and /api/public/home. */
import { getAllSettings, parseJson } from './settings.js';
import { listListedProfiles, serializeProfile, getAuthorsForUserIds } from './profiles.js';
import { listFeaturedSubmissions, serializeSubmission } from './submissions.js';
import { listCurrentEvents, serializeEvent } from './events.js';
import { withSubmissionPreviewImages } from './link-preview.js';
import { countRows, Query } from './data.js';
import { TABLES } from '$lib/constants.js';

export async function getHomeData() {
	const [settings, listedProfiles, featuredSubs, upcomingEvents, pieces] = await Promise.all([
		getAllSettings(),
		listListedProfiles(),
		listFeaturedSubmissions(3),
		listCurrentEvents(3),
		countRows(TABLES.submissions, [Query.equal('status', ['approved', 'featured'])])
	]);

	const authors = await getAuthorsForUserIds(featuredSubs.map((s) => s.user_id));
	const featuredWriting = await withSubmissionPreviewImages(
		featuredSubs.map((s) => serializeSubmission(s, { author: authors[s.user_id] ?? null }))
	);

	return {
		hero: {
			title: settings.hero_title || "Where Bengaluru's writers gather.",
			subtitle: settings.hero_subtitle || ''
		},
		stats: { writers: listedProfiles.length, pieces },
		featuredMembers: listedProfiles
			.filter((profile) => profile.is_featured)
			.slice(0, 3)
			.map((profile) => serializeProfile(profile, { listed: true })),
		featuredWriting,
		upcomingEvents: upcomingEvents.map(serializeEvent),
		siteCopy: {
			mission: settings.mission || '',
			luma_url: settings.luma_url || 'https://lu.ma',
			benefits: parseJson(settings.benefits, [])
		}
	};
}
