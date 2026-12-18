/** Member profiles and the public directory. */
import { createRow, listAllRows, tryGetRow, updateRow, Query } from './data.js';
import { MEMBER_MODERATION_STATUSES, TABLES } from '$lib/constants.js';
import { listSubmissionAuthors } from './submissions.js';
import {
	cleanString,
	cleanTagList,
	cleanLinks,
	ensureOneOf,
	requireString,
	ValidationError
} from './validation.js';

export function profileModerationStatus(profile) {
	if (profile?.is_rejected === true) return 'rejected';
	// The existing approval flag also covers profiles created before rejection was added.
	return profile?.listed === true ? 'approved' : 'pending';
}

export function isPublicApprovedProfile(profile) {
	return !!profile?.is_public && profileModerationStatus(profile) === 'approved';
}

export function isProfileListed(profile, hasApprovedWriting) {
	return isPublicApprovedProfile(profile) && hasApprovedWriting;
}

export function parseLinks(value) {
	if (!value) return [];
	try {
		const arr = JSON.parse(value);
		return Array.isArray(arr) ? arr : [];
	} catch {
		return [];
	}
}

/** Public view of a profile (safe to expose; links honour the public flag). */
export function serializeProfile(profile, { listed }) {
	return {
		profile_id: profile.$id,
		user_id: profile.user_id,
		display_name: profile.display_name,
		photo_url: profile.photo_url ?? '',
		bio: profile.bio ?? '',
		genres: profile.genres ?? [],
		links: profile.is_public ? parseLinks(profile.links) : [],
		location: profile.location ?? 'Bengaluru',
		is_public: !!profile.is_public,
		is_featured: !!profile.is_featured,
		listed
	};
}

export async function getProfileByUserId(userId) {
	const rows = await listAllRows(TABLES.profiles, [Query.equal('user_id', userId), Query.limit(1)]);
	return rows[0] ?? null;
}

export async function getProfileById(profileId) {
	return tryGetRow(TABLES.profiles, profileId);
}

/** Map of user_id -> lightweight author info, for attaching to submissions. */
export async function getAuthorsForUserIds(userIds) {
	const unique = [...new Set(userIds.filter(Boolean))];
	if (!unique.length) return {};
	const rows = await listAllRows(TABLES.profiles, [Query.equal('user_id', unique)]);
	const map = {};
	for (const p of rows) {
		map[p.user_id] = {
			profile_id: p.$id,
			display_name: p.display_name,
			photo_url: p.photo_url ?? '',
			is_public: !!p.is_public
		};
	}
	return map;
}

/**
 * Placeholder name that older code stamped on auto-created profiles. Treated as
 * "no name yet" so those members are still asked to pick one.
 */
const LEGACY_PLACEHOLDER_NAME = 'New member';

/** The member's chosen display name, or '' when they have not set one yet. */
export function displayNameOf(profile) {
	const name = cleanString(profile?.display_name, { max: 128 });
	return name === LEGACY_PLACEHOLDER_NAME ? '' : name;
}

export function hasDisplayName(profile) {
	return displayNameOf(profile).length > 0;
}

/**
 * Create a profile for a freshly registered user if one does not exist yet.
 * The display name is only pre-filled from the Auth account's own name; it is
 * never invented, so the member must enter one before the profile counts as
 * created/complete.
 */
export async function ensureProfile(userId, displayName = '') {
	const existing = await getProfileByUserId(userId);
	if (existing) return existing;
	return createRow(TABLES.profiles, 'unique()', {
		user_id: userId,
		display_name: cleanString(displayName, { max: 128 }),
		bio: '',
		genres: [],
		links: '[]',
		location: 'Bengaluru',
		is_public: true,
		is_featured: false,
		// New profiles start in the moderation queue.
		listed: false
	});
}

export async function updateProfile(userId, input) {
	const profile = await getProfileByUserId(userId);
	if (!profile) throw Object.assign(new Error('Profile not found.'), { status: 404 });

	const data = {};
	if (input.display_name !== undefined)
		data.display_name = requireString(input.display_name, 'Display name', { max: 128 });
	else if (!hasDisplayName(profile)) throw new ValidationError('Display name is required.');
	if (input.bio !== undefined) data.bio = cleanString(input.bio, { max: 4000, trim: false }).trim();
	if (input.genres !== undefined) data.genres = cleanTagList(input.genres);
	if (input.location !== undefined)
		data.location = cleanString(input.location, { max: 128 }) || 'Bengaluru';
	if (input.links !== undefined) data.links = JSON.stringify(cleanLinks(input.links));
	if (input.photo_url !== undefined) data.photo_url = cleanString(input.photo_url, { max: 2048 });
	if (input.is_public !== undefined) data.is_public = !!input.is_public;

	return updateRow(TABLES.profiles, profile.$id, data);
}

/** Parse the ProfileForm fields out of FormData and persist them. */
export async function saveProfileFromFormData(userId, formData) {
	const labels = formData.getAll('link_label');
	const urls = formData.getAll('link_url');
	const links = urls
		.map((u, i) => ({ url: String(u), label: String(labels[i] ?? '') }))
		.filter((l) => l.url.trim());

	return updateProfile(userId, {
		display_name: formData.get('display_name'),
		bio: formData.get('bio'),
		genres: formData.get('genres'),
		location: formData.get('location'),
		links,
		is_public: formData.get('is_public') === 'on' || formData.get('is_public') === 'true'
	});
}

export async function setProfilePhoto(userId, photoUrl) {
	const profile = await getProfileByUserId(userId);
	if (!profile) throw Object.assign(new Error('Profile not found.'), { status: 404 });
	return updateRow(TABLES.profiles, profile.$id, { photo_url: photoUrl });
}

/** A profile is "complete" once it has a name, a bio and at least one genre. */
export function isProfileComplete(profile) {
	if (!profile) return false;
	const bio = (profile.bio ?? '').trim();
	const genres = profile.genres ?? [];
	return hasDisplayName(profile) && bio.length > 0 && genres.length >= 1;
}

export async function listListedProfiles() {
	const [profiles, { approved }] = await Promise.all([
		listAllRows(TABLES.profiles, [Query.equal('is_public', true), Query.equal('listed', true)]),
		listSubmissionAuthors({ publicOnly: true })
	]);
	return profiles.filter((profile) => isProfileListed(profile, approved.has(profile.user_id)));
}

/**
 * Build the directory listing with optional in-memory filters.
 * Returns `{ members, genres }` where `genres` is the union for filter chips.
 */
export async function listDirectory({ search = '', genre = '', focus = '' } = {}) {
	const visible = await listListedProfiles();

	const genreSet = new Set();
	for (const p of visible) for (const g of p.genres ?? []) genreSet.add(g);

	const term = search.trim().toLowerCase();
	const genreFilter = genre.trim().toLowerCase();
	const focusFilter = focus.trim().toLowerCase();

	const members = visible
		.filter((p) => {
			if (genreFilter && !(p.genres ?? []).some((g) => g.toLowerCase() === genreFilter))
				return false;
			if (focusFilter && !(p.genres ?? []).some((g) => g.toLowerCase().includes(focusFilter)))
				return false;
			if (term) {
				const haystack = [p.display_name, p.bio, (p.genres ?? []).join(' '), p.location]
					.join(' ')
					.toLowerCase();
				if (!haystack.includes(term)) return false;
			}
			return true;
		})
		.map((p) => ({
			profile_id: p.$id,
			user_id: p.user_id,
			display_name: p.display_name,
			photo_url: p.photo_url ?? '',
			bio: p.bio ?? '',
			genres: p.genres ?? [],
			location: p.location ?? 'Bengaluru',
			is_featured: !!p.is_featured
		}))
		.sort((a, b) => {
			if (a.is_featured !== b.is_featured) return a.is_featured ? -1 : 1;
			return (a.display_name ?? '').localeCompare(b.display_name ?? '');
		});

	return { members, genres: [...genreSet].sort((a, b) => a.localeCompare(b)) };
}

/** All profiles with their moderation state, directory eligibility and writing activity. */
export async function listProfilesForModeration() {
	const [profiles, { submitted, approved }] = await Promise.all([
		listAllRows(TABLES.profiles),
		listSubmissionAuthors()
	]);
	return profiles.map((profile) => {
		const hasApprovedWriting = approved.has(profile.user_id);
		const listed = isProfileListed(profile, hasApprovedWriting);
		return {
			profile: serializeProfile(profile, { listed }),
			listed,
			moderation_status: profileModerationStatus(profile),
			complete: isProfileComplete(profile),
			has_submission: submitted.has(profile.user_id),
			has_approved_writing: hasApprovedWriting,
			raw_id: profile.$id,
			user_id: profile.user_id,
			created_at: profile.$createdAt
		};
	});
}

export async function moderateProfile(profileId, status) {
	ensureOneOf(status, MEMBER_MODERATION_STATUSES, 'member moderation status');
	const profile = await getProfileById(profileId);
	if (!profile) throw Object.assign(new Error('Profile not found.'), { status: 404 });
	return updateRow(TABLES.profiles, profileId, {
		listed: status === 'approved',
		is_rejected: status === 'rejected'
	});
}

export async function setFeatured(profileId, isFeatured) {
	return updateRow(TABLES.profiles, profileId, { is_featured: !!isFeatured });
}
