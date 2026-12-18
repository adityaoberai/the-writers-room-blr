/**
 * Idempotent provisioning for The Writers' Room BLR.
 *
 * Creates the database, tables, columns and indexes described in the spec data
 * model, the storage buckets, and seeds badges and site copy. Safe to run
 * repeatedly; existing resources (HTTP 409) are skipped.
 *
 * Run with:  node --env-file=.env scripts/provision.mjs
 */
import {
	Client,
	TablesDB,
	Storage,
	Messaging,
	Users,
	Permission,
	Role,
	Query,
	ID
} from 'node-appwrite';
import {
	DATABASE_ID,
	PHOTO_BUCKET_ID,
	SUBMISSION_IMAGE_BUCKET_ID,
	FEEDBACK_BUCKET_ID,
	TABLES,
	ROLES,
	USER_STATUSES,
	CONTENT_TYPES,
	SUBMISSION_STATUSES,
	EVENT_SOURCES,
	BADGE_CRITERIA,
	FEEDBACK_CATEGORIES,
	FEEDBACK_STATUSES,
	MESSAGING,
	WELCOME_EMAIL_SETTING_KEYS,
	WELCOME_EMAIL_DEFAULTS
} from '../src/lib/constants.js';

const endpoint = process.env.APPWRITE_ENDPOINT;
const project = process.env.APPWRITE_PROJECT_ID;
const apiKey = process.env.APPWRITE_API_KEY;

if (!endpoint || !project || !apiKey) {
	console.error('Missing APPWRITE_ENDPOINT / APPWRITE_PROJECT_ID / APPWRITE_API_KEY.');
	console.error('Run with: node --env-file=.env scripts/provision.mjs');
	process.exit(1);
}

const client = new Client().setEndpoint(endpoint).setProject(project).setKey(apiKey);
const tablesDB = new TablesDB(client);
const storage = new Storage(client);
const messaging = new Messaging(client);
const users = new Users(client);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Run an async creation, swallowing "already exists" (409) so the script is idempotent. */
async function ensure(label, fn) {
	try {
		await fn();
		console.log(`  ✓ created ${label}`);
	} catch (err) {
		if (err?.code === 409) {
			console.log(`  • exists  ${label}`);
		} else {
			console.error(`  ✗ failed  ${label}: ${err?.message || err}`);
			throw err;
		}
	}
}

/**
 * Schema definition. Each column declares a type that maps to a typed
 * node-appwrite column creator. Required columns never carry a default
 * (Appwrite rejects that combination), and arrays never carry a default.
 */
const SCHEMA = [
	{
		id: TABLES.users,
		name: 'Users',
		columns: [
			{ key: 'email', type: 'email', required: true },
			{ key: 'role', type: 'enum', elements: ROLES, default: 'member' },
			{ key: 'status', type: 'enum', elements: USER_STATUSES, default: 'active' },
			{ key: 'last_login_at', type: 'datetime' }
		],
		indexes: [
			{ key: 'idx_email', type: 'unique', columns: ['email'] },
			{ key: 'idx_role', type: 'key', columns: ['role'] }
		]
	},
	{
		id: TABLES.profiles,
		name: 'Profiles',
		columns: [
			{ key: 'user_id', type: 'varchar', size: 64, required: true },
			{ key: 'display_name', type: 'varchar', size: 128, required: true },
			{ key: 'photo_url', type: 'varchar', size: 2048 },
			{ key: 'bio', type: 'text' },
			{ key: 'genres', type: 'varchar', size: 64, array: true },
			{ key: 'links', type: 'text' },
			{ key: 'location', type: 'varchar', size: 128, default: 'Bengaluru' },
			{ key: 'is_public', type: 'boolean', default: true },
			{ key: 'is_featured', type: 'boolean', default: false },
			{ key: 'listed', type: 'boolean', default: false },
			{ key: 'is_rejected', type: 'boolean', default: false }
		],
		indexes: [
			{ key: 'idx_user', type: 'unique', columns: ['user_id'] },
			{ key: 'idx_public', type: 'key', columns: ['is_public'] },
			{ key: 'idx_listed', type: 'key', columns: ['listed'] },
			{ key: 'idx_featured', type: 'key', columns: ['is_featured'] },
			{ key: 'idx_name_search', type: 'fulltext', columns: ['display_name'] }
		]
	},
	{
		id: TABLES.submissions,
		name: 'Writing Submissions',
		columns: [
			{ key: 'user_id', type: 'varchar', size: 64, required: true },
			{ key: 'title', type: 'varchar', size: 256, required: true },
			{ key: 'summary', type: 'varchar', size: 1024 },
			{ key: 'content_type', type: 'enum', elements: CONTENT_TYPES, default: 'blog' },
			{ key: 'status', type: 'enum', elements: SUBMISSION_STATUSES, default: 'pending' },
			{ key: 'tags', type: 'varchar', size: 64, array: true },
			{ key: 'moderated_by', type: 'varchar', size: 64 },
			{ key: 'moderated_at', type: 'datetime' },
			{ key: 'image_url', type: 'varchar', size: 2048 },
			// Combined, full-text-indexed haystack (title + summary + tags + author name).
			{ key: 'search_text', type: 'longtext' },
			{ key: 'external_url', type: 'url' }
		],
		indexes: [
			{ key: 'idx_user', type: 'key', columns: ['user_id'] },
			{ key: 'idx_status', type: 'key', columns: ['status'] },
			{ key: 'idx_type', type: 'key', columns: ['content_type'] },
			{ key: 'idx_title_search', type: 'fulltext', columns: ['title'] },
			{ key: 'idx_title_unique', type: 'unique', columns: ['title'] },
			{ key: 'idx_search', type: 'fulltext', columns: ['search_text'] }
		]
	},
	{
		id: TABLES.events,
		name: 'Events',
		columns: [
			{ key: 'title', type: 'varchar', size: 256, required: true },
			{ key: 'start_at', type: 'datetime' },
			{ key: 'end_at', type: 'datetime' },
			{ key: 'location', type: 'varchar', size: 256 },
			{ key: 'description', type: 'text' },
			{ key: 'source', type: 'enum', elements: EVENT_SOURCES, default: 'manual' },
			{ key: 'external_url', type: 'url' }
		],
		indexes: [{ key: 'idx_start', type: 'key', columns: ['start_at'] }]
	},
	{
		id: TABLES.badges,
		name: 'Badges',
		columns: [
			{ key: 'name', type: 'varchar', size: 128, required: true },
			{ key: 'description', type: 'varchar', size: 512 },
			{ key: 'icon', type: 'varchar', size: 64 },
			{ key: 'criteria_type', type: 'enum', elements: BADGE_CRITERIA, default: 'submissions' },
			{ key: 'criteria_value', type: 'integer', min: 0, default: 0 },
			{ key: 'is_active', type: 'boolean', default: true }
		],
		indexes: [{ key: 'idx_criteria', type: 'key', columns: ['criteria_type'] }]
	},
	{
		id: TABLES.userBadges,
		name: 'User Badges',
		columns: [
			{ key: 'user_id', type: 'varchar', size: 64, required: true },
			{ key: 'badge_id', type: 'varchar', size: 64, required: true },
			{ key: 'earned_at', type: 'datetime' }
		],
		indexes: [
			{ key: 'idx_user', type: 'key', columns: ['user_id'] },
			{ key: 'idx_unique', type: 'unique', columns: ['user_id', 'badge_id'] }
		]
	},
	{
		id: TABLES.siteSettings,
		name: 'Site Settings',
		columns: [
			{ key: 'key', type: 'varchar', size: 128, required: true },
			{ key: 'value', type: 'mediumtext' }
		],
		indexes: [{ key: 'idx_key', type: 'unique', columns: ['key'] }]
	},
	{
		id: TABLES.feedback,
		name: 'Feedback',
		columns: [
			{ key: 'user_id', type: 'varchar', size: 64, required: true },
			{ key: 'email', type: 'email' },
			{ key: 'category', type: 'enum', elements: FEEDBACK_CATEGORIES, default: 'other' },
			{ key: 'message', type: 'text', required: true },
			{ key: 'page', type: 'varchar', size: 256 },
			{ key: 'attachment_url', type: 'varchar', size: 2048 },
			{ key: 'status', type: 'enum', elements: FEEDBACK_STATUSES, default: 'new' },
			{ key: 'reviewed_by', type: 'varchar', size: 64 },
			{ key: 'reviewed_at', type: 'datetime' }
		],
		indexes: [
			{ key: 'idx_user', type: 'key', columns: ['user_id'] },
			{ key: 'idx_status', type: 'key', columns: ['status'] }
		]
	}
];

function createColumn(databaseId, tableId, c) {
	const base = { databaseId, tableId, key: c.key, required: !!c.required };
	// Defaults are only valid on optional, non-array columns.
	const canDefault = !c.required && !c.array && c.default !== undefined;
	switch (c.type) {
		case 'varchar':
			return tablesDB.createVarcharColumn({
				...base,
				size: c.size,
				array: !!c.array,
				...(canDefault ? { default: c.default } : {})
			});
		case 'text':
			return tablesDB.createTextColumn({
				...base,
				array: !!c.array,
				...(canDefault ? { default: c.default } : {})
			});
		case 'mediumtext':
			return tablesDB.createMediumtextColumn({
				...base,
				array: !!c.array,
				...(canDefault ? { default: c.default } : {})
			});
		case 'longtext':
			return tablesDB.createLongtextColumn({
				...base,
				array: !!c.array,
				...(canDefault ? { default: c.default } : {})
			});
		case 'boolean':
			return tablesDB.createBooleanColumn({
				...base,
				array: !!c.array,
				...(canDefault ? { default: c.default } : {})
			});
		case 'integer':
			return tablesDB.createIntegerColumn({
				...base,
				array: !!c.array,
				...(c.min !== undefined ? { min: c.min } : {}),
				...(c.max !== undefined ? { max: c.max } : {}),
				...(canDefault ? { default: c.default } : {})
			});
		case 'datetime':
			return tablesDB.createDatetimeColumn({
				...base,
				array: !!c.array,
				...(canDefault ? { default: c.default } : {})
			});
		case 'email':
			return tablesDB.createEmailColumn({
				...base,
				array: !!c.array,
				...(canDefault ? { default: c.default } : {})
			});
		case 'url':
			return tablesDB.createUrlColumn({
				...base,
				array: !!c.array,
				...(canDefault ? { default: c.default } : {})
			});
		case 'enum':
			return tablesDB.createEnumColumn({
				...base,
				elements: c.elements,
				array: !!c.array,
				...(canDefault ? { default: c.default } : {})
			});
		default:
			throw new Error(`Unknown column type: ${c.type}`);
	}
}

/** Poll until every column on a table reports `available`, so indexes can be created. */
async function waitForColumns(databaseId, tableId) {
	for (let attempt = 0; attempt < 40; attempt++) {
		const { columns } = await tablesDB.listColumns({ databaseId, tableId });
		const pending = columns.filter((c) => c.status !== 'available');
		if (pending.length === 0) return;
		const failed = pending.filter((c) => c.status === 'failed');
		if (failed.length) {
			console.warn(`    ! columns failed on ${tableId}: ${failed.map((c) => c.key).join(', ')}`);
		}
		await sleep(1000);
	}
	console.warn(`    ! timed out waiting for columns on ${tableId}`);
}

const INDEX_TYPE = { key: 'key', unique: 'unique', fulltext: 'fulltext' };

async function provisionDatabase() {
	console.log(`Database "${DATABASE_ID}"`);
	await ensure(`database ${DATABASE_ID}`, () =>
		tablesDB.create({ databaseId: DATABASE_ID, name: "The Writers' Room" })
	);

	for (const table of SCHEMA) {
		console.log(`Table "${table.id}"`);
		await ensure(`table ${table.id}`, () =>
			tablesDB.createTable({
				databaseId: DATABASE_ID,
				tableId: table.id,
				name: table.name,
				rowSecurity: false,
				permissions: []
			})
		);
		for (const column of table.columns) {
			await ensure(`column ${table.id}.${column.key}`, () =>
				createColumn(DATABASE_ID, table.id, column)
			);
		}
		await waitForColumns(DATABASE_ID, table.id);
		for (const index of table.indexes) {
			await ensure(`index ${table.id}.${index.key}`, () =>
				tablesDB.createIndex({
					databaseId: DATABASE_ID,
					tableId: table.id,
					key: index.key,
					type: INDEX_TYPE[index.type],
					columns: index.columns
				})
			);
		}
	}
}

const BUCKETS = [
	{ id: PHOTO_BUCKET_ID, name: 'Profile Photos' },
	{ id: SUBMISSION_IMAGE_BUCKET_ID, name: 'Submission Images' },
	{ id: FEEDBACK_BUCKET_ID, name: 'Feedback Uploads' }
];

async function provisionBuckets() {
	for (const bucket of BUCKETS) {
		console.log(`Bucket "${bucket.id}"`);
		await ensure(`bucket ${bucket.id}`, () =>
			storage.createBucket({
				bucketId: bucket.id,
				name: bucket.name,
				permissions: [Permission.read(Role.any())],
				fileSecurity: false,
				enabled: true,
				maximumFileSize: 100 * 1024 * 1024
			})
		);
	}
}

async function seedRow(tableId, rowId, data) {
	await ensure(`seed ${tableId}/${rowId}`, () =>
		tablesDB.createRow({ databaseId: DATABASE_ID, tableId, rowId, data })
	);
}

/** Delete a row if it exists, swallowing 404 so cleanup is idempotent. */
async function removeRow(tableId, rowId) {
	try {
		await tablesDB.deleteRow({ databaseId: DATABASE_ID, tableId, rowId });
		console.log(`  ✓ removed ${tableId}/${rowId}`);
	} catch (err) {
		if (err?.code === 404) {
			console.log(`  • absent  ${tableId}/${rowId}`);
		} else {
			console.error(`  ✗ failed  remove ${tableId}/${rowId}: ${err?.message || err}`);
			throw err;
		}
	}
}

/**
 * Bring enum columns in line with the current constants. Appwrite keeps the
 * element list from when a column was created, so retired values are dropped
 * (cleanupLegacySeeds deletes their rows first) and newly added badge
 * criteria become valid before seeding.
 */
async function syncEnumColumns() {
	console.log('Syncing enum columns with current constants');
	const enums = [
		{
			tableId: TABLES.badges,
			key: 'criteria_type',
			elements: BADGE_CRITERIA,
			required: false,
			xdefault: 'submissions'
		}
	];
	for (const e of enums) {
		try {
			// The SDK requires xdefault to be passed explicitly; null for required columns.
			await tablesDB.updateEnumColumn({
				databaseId: DATABASE_ID,
				tableId: e.tableId,
				key: e.key,
				elements: e.elements,
				required: e.required,
				xdefault: e.xdefault ?? null
			});
			console.log(`  ✓ synced  ${e.tableId}.${e.key}`);
		} catch (err) {
			console.error(`  ✗ failed  ${e.tableId}.${e.key}: ${err?.message || err}`);
			throw err;
		}
	}
	// Column updates settle asynchronously; give them a moment before seeding.
	await sleep(1500);
}

/**
 * Remove seeds from earlier versions that no longer apply. Points were
 * retired entirely (seals now track progression directly), which removes
 * the reward rules and the remaining points-threshold badges. Newcomer is
 * now earned directly through profile completion. The activity_logs table
 * is left untouched as a historical record.
 */
async function cleanupLegacySeeds() {
	console.log('Removing retired reward rules and badges');
	for (const key of [
		'attendance',
		'referral',
		'prompt_participation',
		'submission',
		'profile_completion'
	]) {
		await removeRow(TABLES.rewardsRules, `rule_${key}`);
	}
	const retiredBadges = [
		'badge_regular_attendee',
		'badge_profile_complete',
		'badge_regular',
		'badge_pillar'
	];
	for (const id of retiredBadges) {
		await removeRow(TABLES.badges, id);
	}

	// Drop earned rows pointing at retired badges so badge counts stay honest.
	for (let i = 0; i < 100; i++) {
		const res = await tablesDB.listRows({
			databaseId: DATABASE_ID,
			tableId: TABLES.userBadges,
			queries: [Query.equal('badge_id', retiredBadges), Query.limit(100)]
		});
		const rows = res.rows ?? res.documents ?? [];
		if (!rows.length) break;
		for (const row of rows) {
			await removeRow(TABLES.userBadges, row.$id);
		}
		if (rows.length < 100) break;
	}
}

async function seedData() {
	console.log('Seeding badges and site copy');

	const badges = [
		{
			id: 'newcomer',
			name: 'Newcomer',
			icon: 'seedling',
			criteria_type: 'profile_completion',
			criteria_value: 1,
			description: 'Completed your member profile.'
		},
		{
			id: 'first_words',
			name: 'First Words',
			icon: 'feather',
			criteria_type: 'submissions',
			criteria_value: 1,
			description: 'Shared your first piece of writing.'
		},
		{
			id: 'storyteller',
			name: 'Storyteller',
			icon: 'book',
			criteria_type: 'submissions',
			criteria_value: 5,
			description: 'Published five pieces with the community.'
		},
		{
			id: 'prolific_pen',
			name: 'Prolific Pen',
			icon: 'sparkles',
			criteria_type: 'submissions',
			criteria_value: 10,
			description: 'Ten pieces and counting.'
		},
		{
			id: 'front_page',
			name: 'Front Page',
			icon: 'laurel',
			criteria_type: 'featured',
			criteria_value: 1,
			description: 'Had a piece featured by the room.'
		},
		{
			id: 'range',
			name: 'Range',
			icon: 'palette',
			criteria_type: 'content_types',
			criteria_value: 3,
			description: 'Shared work in three different formats.'
		},
		{
			id: 'steady_pen',
			name: 'Steady Pen',
			icon: 'quill',
			criteria_type: 'active_months',
			criteria_value: 3,
			description: 'Shared writing in three different months.'
		}
	];
	for (const b of badges) {
		const { id, ...data } = b;
		await seedRow(TABLES.badges, `badge_${id}`, { ...data, is_active: true });
	}

	const benefits = JSON.stringify([
		{
			title: 'Focused writing sessions',
			body: 'Phones down, timers on. Three hours of distraction-free writing with fellow writers.',
			icon: 'pen'
		},
		{
			title: 'Work first, network second',
			body: 'The session is for quiet writing on your own; introductions wait for the show-and-tell.',
			icon: 'pen'
		},
		{
			title: 'A real community',
			body: 'Meet writers across genres: fiction, essays, newsletters and research.',
			icon: 'people'
		},
		{
			title: 'Share your work',
			body: 'Publish blogs, essays and excerpts to a directory of people who actually read.',
			icon: 'book'
		}
	]);

	const settings = [
		{ key: 'hero_title', value: "Where Bengaluru's writers gather." },
		{
			key: 'hero_subtitle',
			value:
				'For the novel in your drawer, the newsletter you keep postponing, the essay that needs one more pass.'
		},
		{
			key: 'mission',
			value:
				'The Writers’ Room BLR is a calm, focused space for writers in Bengaluru. We meet for quiet co-working, each of us carrying our own writing tools, to write together, share work, and build the kind of steady community that makes the writing life less lonely.'
		},
		{ key: 'luma_url', value: 'https://luma.com/the-writers-room' },
		{ key: 'benefits', value: benefits },
		// Welcome email copy; admins edit it from the dashboard, so seeds never overwrite.
		{ key: WELCOME_EMAIL_SETTING_KEYS.subject, value: WELCOME_EMAIL_DEFAULTS.subject },
		{ key: WELCOME_EMAIL_SETTING_KEYS.body, value: WELCOME_EMAIL_DEFAULTS.body }
	];
	for (const s of settings) {
		await seedRow(TABLES.siteSettings, `setting_${s.key}`, s);
	}

	// Events are not seeded; upcoming and past meetups are driven entirely by the
	// events table, managed by admins from the dashboard.
}

/** Fetch every row of a table (minimal fields), paging past the 100-row ceiling. */
async function scanAll(tableId, select) {
	const out = [];
	let cursor = null;
	for (let i = 0; i < 200; i++) {
		const queries = [Query.limit(100)];
		if (select) queries.push(Query.select(select));
		if (cursor) queries.push(Query.cursorAfter(cursor));
		const res = await tablesDB.listRows({ databaseId: DATABASE_ID, tableId, queries });
		const rows = res.rows ?? res.documents ?? [];
		out.push(...rows);
		if (rows.length < 100) break;
		cursor = rows[rows.length - 1].$id;
	}
	return out;
}

/** Populate `search_text` (title + summary + tags + author name) on rows missing it. */
async function backfillSearchText() {
	const profiles = await scanAll(TABLES.profiles, ['user_id', 'display_name']);
	const nameByUser = Object.fromEntries(profiles.map((p) => [p.user_id, p.display_name ?? '']));
	const rows = await scanAll(TABLES.submissions);

	let backfilled = 0;
	for (const r of rows) {
		const text = [r.title, r.summary, ...(r.tags ?? []), nameByUser[r.user_id]]
			.filter(Boolean)
			.join(' ')
			.slice(0, 8000);
		if ((r.search_text ?? '') === text) continue;
		await tablesDB.updateRow({
			databaseId: DATABASE_ID,
			tableId: TABLES.submissions,
			rowId: r.$id,
			data: { search_text: text }
		});
		backfilled++;
	}
	console.log(`  ✓ backfilled search_text on ${backfilled} submission(s)`);
}

/** Mirror of the app's isProfileComplete. */
function profileComplete(profile) {
	if (!profile) return false;
	return (
		!!profile.display_name &&
		(profile.bio ?? '').trim().length > 0 &&
		(profile.genres ?? []).length >= 1
	);
}

/**
 * Recompute seals for every member from their profile and submissions,
 * mirroring the app's recomputeBadges. The app grants when a profile or
 * submission changes, so newly introduced seals and interrupted writes need
 * this catch-up pass.
 */
async function backfillAwards() {
	console.log('Backfilling seals');
	const badges = (await scanAll(TABLES.badges)).filter((b) => b.is_active);
	const earned = await scanAll(TABLES.userBadges);
	const subs = await scanAll(TABLES.submissions);
	const profiles = await scanAll(TABLES.profiles);

	const earnedSet = new Set(earned.map((r) => `${r.user_id}:${r.badge_id}`));
	const profileByUser = new Map(profiles.map((p) => [p.user_id, p]));
	const users = new Set([...subs.map((s) => s.user_id), ...profiles.map((p) => p.user_id)]);

	let granted = 0;
	for (const userId of users) {
		const mine = subs.filter((s) => s.user_id === userId);
		const visible = mine.filter((s) => s.status !== 'rejected');
		const metrics = {
			profile_completion: profileComplete(profileByUser.get(userId)) ? 1 : 0,
			submissions: visible.length,
			featured: mine.filter((s) => s.status === 'featured').length,
			content_types: new Set(visible.map((s) => s.content_type).filter(Boolean)).size,
			active_months: new Set(visible.map((s) => (s.$createdAt ?? '').slice(0, 7)).filter(Boolean))
				.size
		};
		for (const badge of badges) {
			if (earnedSet.has(`${userId}:${badge.$id}`)) continue;
			if ((metrics[badge.criteria_type] ?? -1) < badge.criteria_value) continue;
			await ensure(`award ${badge.$id} -> ${userId}`, () =>
				tablesDB.createRow({
					databaseId: DATABASE_ID,
					tableId: TABLES.userBadges,
					rowId: ID.unique(),
					data: { user_id: userId, badge_id: badge.$id, earned_at: new Date().toISOString() }
				})
			);
			granted++;
		}
	}
	console.log(`  ✓ ${granted} seal(s) backfilled`);
}

/**
 * Appwrite Messaging: the Resend email provider and the CC inbox.
 *
 * The provider is created on the first run and updated on later runs, so a
 * rotated RESEND_API_KEY or a changed sender/reply-to takes effect by simply
 * re-running this script. Appwrite addresses CC recipients by target id, so the
 * organiser's inbox is kept as an Auth user with an email target; the app
 * looks that target up at send time.
 */
async function provisionMessaging() {
	console.log('Messaging (Resend)');
	const resendKey = process.env.RESEND_API_KEY;
	const fromEmail = (process.env.MESSAGING_FROM_EMAIL || MESSAGING.fromEmail).trim().toLowerCase();
	const fromName = process.env.MESSAGING_FROM_NAME || MESSAGING.fromName;
	const replyTo = (process.env.MESSAGING_REPLY_TO || MESSAGING.replyTo).trim().toLowerCase();
	const cc = (process.env.MESSAGING_CC || MESSAGING.cc).trim().toLowerCase();

	if (!resendKey) {
		console.log('  • skipped  Resend provider (set RESEND_API_KEY to create or update it)');
	} else {
		const provider = {
			providerId: MESSAGING.providerId,
			name: MESSAGING.providerName,
			apiKey: resendKey,
			fromName,
			fromEmail,
			replyToName: fromName,
			replyToEmail: replyTo,
			enabled: true
		};
		try {
			await messaging.createResendProvider(provider);
			console.log(
				`  ✓ created provider ${MESSAGING.providerId} (${fromEmail}, reply-to ${replyTo})`
			);
		} catch (err) {
			if (err?.code !== 409) throw err;
			await messaging.updateResendProvider(provider);
			console.log(
				`  ✓ updated provider ${MESSAGING.providerId} (${fromEmail}, reply-to ${replyTo})`
			);
		}
	}

	const existing = await users.list({ queries: [Query.equal('email', cc), Query.limit(1)] });
	let inbox = existing.users?.[0];
	if (inbox) {
		console.log(`  • exists  CC inbox user ${cc}`);
	} else {
		inbox = await users.create({ userId: ID.unique(), email: cc, name: 'Community inbox' });
		console.log(`  ✓ created CC inbox user ${cc}`);
	}
	const hasEmailTarget = (inbox.targets ?? []).some((t) => t.providerType === 'email');
	if (!hasEmailTarget) {
		await ensure(`email target for ${cc}`, () =>
			users.createTarget({
				userId: inbox.$id,
				targetId: ID.unique(),
				providerType: 'email',
				identifier: cc
			})
		);
	}
}

async function main() {
	console.log(`Provisioning project "${project}" at ${endpoint}\n`);
	await provisionDatabase();
	await provisionBuckets();
	await provisionMessaging();
	await cleanupLegacySeeds();
	await syncEnumColumns();
	await seedData();
	await backfillAwards();
	await backfillSearchText();
	console.log('\nDone. Schema, buckets, messaging and seed data are in place.');
}

main().catch((err) => {
	console.error('\nProvisioning failed:', err?.message || err);
	process.exit(1);
});
