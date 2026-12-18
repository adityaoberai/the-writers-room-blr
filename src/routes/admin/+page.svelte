<script>
	import { enhance } from '$app/forms';
	import { SvelteSet } from 'svelte/reactivity';
	import Seo from '$lib/components/Seo.svelte';
	import FormFeedback from '$lib/components/FormFeedback.svelte';
	import TableFilters from '$lib/components/TableFilters.svelte';
	import { formatDate, formatDateTime, toDateTimeLocal } from '$lib/format.js';
	import { MEMBER_EMAIL_AUDIENCES, membersInAudience } from '$lib/member-audiences.js';
	import {
		SUBMISSION_STATUSES,
		MEMBER_MODERATION_STATUSES,
		FEEDBACK_CATEGORIES,
		FEEDBACK_CATEGORY_LABELS
	} from '$lib/constants.js';

	let { data, form } = $props();
	const d = $derived(data.dashboard);

	// Which scheduled event is currently being edited inline (by id), if any.
	let editingId = $state(null);
	const eventStatusLabel = { upcoming: 'Upcoming', ongoing: 'Happening now', ended: 'Ended' };

	const tabs = [
		{ id: 'overview', label: 'Overview' },
		{ id: 'members', label: 'Members' },
		{ id: 'submissions', label: 'Submissions' },
		{ id: 'featured', label: 'Featured' },
		{ id: 'feedback', label: 'Feedback' },
		{ id: 'messages', label: 'Messages' },
		{ id: 'content', label: 'Site content' },
		{ id: 'events', label: 'Events' }
	];
	let tab = $state('overview');

	let audience = $state('selected');
	const selected = new SvelteSet();
	let recipientFilter = $state('');
	let messageSubject = $state('');
	let messageBody = $state('');
	let sending = $state('');
	const audienceOptions = $derived(
		MEMBER_EMAIL_AUDIENCES.map((preset) => ({
			...preset,
			members: membersInAudience(data.recipients, preset)
		}))
	);
	const activeAudience = $derived(audienceOptions.find(({ value }) => value === audience));
	const recipientCount = $derived(activeAudience?.members.length ?? selected.size);
	const visibleRecipients = $derived.by(() => {
		const term = recipientFilter.trim().toLowerCase();
		const recipients = activeAudience?.members ?? data.recipients;
		return recipients.filter((r) => `${r.display_name} ${r.email}`.toLowerCase().includes(term));
	});
	function toggleRecipient(id) {
		if (selected.has(id)) selected.delete(id);
		else selected.add(id);
	}
	function selectVisible() {
		for (const r of visibleRecipients) selected.add(r.user_id);
	}
	/** Jump to the Messages tab with one member pre-selected. */
	function emailMember(userId) {
		selected.clear();
		selected.add(userId);
		audience = 'selected';
		tab = 'messages';
	}
	const messageStatusClass = {
		sent: 'pill-green',
		processing: 'pill-amber',
		scheduled: 'pill-amber',
		failed: 'pill-red',
		draft: 'pill-gray'
	};

	const statusClass = {
		approved: 'pill-green',
		featured: 'pill-amber',
		rejected: 'pill-red',
		pending: 'pill-gray'
	};

	const feedbackStatusClass = {
		new: 'pill-amber',
		reviewed: 'pill-gray',
		resolved: 'pill-green'
	};

	// ---- Table filters -------------------------------------------------------
	// Each table gets a free-text search plus a few select filters. Filtering is
	// done client-side over the already-loaded dashboard data.
	const matches = (term, ...fields) =>
		!term ||
		fields.some((f) =>
			String(f ?? '')
				.toLowerCase()
				.includes(term)
		);
	const options = (values, labels = {}) =>
		values.map((v) => ({ value: v, label: labels[v] ?? v.charAt(0).toUpperCase() + v.slice(1) }));

	let memberSearch = $state('');
	let memberFilters = $state({ moderation: '', listing: '', profile: '', role: '' });
	const memberStatusLabels = { pending: 'In review', approved: 'Approved', rejected: 'Rejected' };
	const memberFields = [
		{
			key: 'moderation',
			label: 'Review',
			options: options(MEMBER_MODERATION_STATUSES, memberStatusLabels)
		},
		{
			key: 'listing',
			label: 'Listing',
			options: [
				{ value: 'listed', label: 'Listed' },
				{ value: 'unlisted', label: 'Unlisted' },
				{ value: 'featured', label: 'Featured' }
			]
		},
		{
			key: 'profile',
			label: 'Profile',
			options: [
				{ value: 'complete', label: 'Complete' },
				{ value: 'incomplete', label: 'Incomplete' },
				{ value: 'private', label: 'Private' }
			]
		},
		{
			key: 'role',
			label: 'Role',
			options: [
				{ value: 'admin', label: 'Admins' },
				{ value: 'member', label: 'Members' }
			]
		}
	];
	const filteredMembers = $derived.by(() => {
		const term = memberSearch.trim().toLowerCase();
		const { moderation, listing, profile, role } = memberFilters;
		return d.queues.members.filter((m) => {
			if (moderation && m.moderation_status !== moderation) return false;
			if (listing === 'listed' && !m.listed) return false;
			if (listing === 'unlisted' && m.listed) return false;
			if (listing === 'featured' && !m.profile.is_featured) return false;
			if (profile === 'complete' && !m.complete) return false;
			if (profile === 'incomplete' && m.complete) return false;
			if (profile === 'private' && m.profile.is_public) return false;
			if (role === 'admin' && !m.is_admin) return false;
			if (role === 'member' && m.is_admin) return false;
			return matches(term, m.profile.display_name, m.profile.location);
		});
	});

	let submissionSearch = $state('');
	let submissionFilters = $state({ status: '', type: '' });
	const submissionTypes = $derived.by(() => {
		const seen = {};
		for (const s of d.queues.submissions) seen[s.content_type] = s.content_type_label;
		return Object.entries(seen).map(([value, label]) => ({ value, label }));
	});
	const submissionFields = $derived([
		{ key: 'status', label: 'Status', options: options(SUBMISSION_STATUSES) },
		{ key: 'type', label: 'Type', options: submissionTypes }
	]);
	const filteredSubmissions = $derived.by(() => {
		const term = submissionSearch.trim().toLowerCase();
		const { status, type } = submissionFilters;
		return d.queues.submissions.filter((s) => {
			if (status && s.status !== status) return false;
			if (type && s.content_type !== type) return false;
			return matches(term, s.title, s.author?.display_name);
		});
	});

	let featuredSearch = $state('');
	let featuredFilters = $state({ status: '' });
	const featuredFields = [
		{
			key: 'status',
			label: 'Status',
			options: [
				{ value: 'featured', label: 'Featured' },
				{ value: 'approved', label: 'Not featured' }
			]
		}
	];
	const filteredApproved = $derived.by(() => {
		const term = featuredSearch.trim().toLowerCase();
		const { status } = featuredFilters;
		return data.approvedSubmissions.filter((s) => {
			if (status && s.status !== status) return false;
			return matches(term, s.title, s.author?.display_name);
		});
	});

	let feedbackSearch = $state('');
	let feedbackFilters = $state({ category: '', status: '' });
	const feedbackFields = [
		{
			key: 'category',
			label: 'About',
			options: options(FEEDBACK_CATEGORIES, FEEDBACK_CATEGORY_LABELS)
		},
		{ key: 'status', label: 'Status', options: options(['new', 'reviewed', 'resolved']) }
	];
	const filteredFeedback = $derived.by(() => {
		const term = feedbackSearch.trim().toLowerCase();
		const { category, status } = feedbackFilters;
		return d.queues.feedback.filter((f) => {
			if (category && f.category !== category) return false;
			if (status && f.status !== status) return false;
			return matches(term, f.message, f.author?.display_name, f.email, f.page);
		});
	});

	const blankBenefit = () => ({ title: '', body: '', icon: 'pen' });

	// The benefits ledger is edited as a whole list, so rows live in local state
	// while the admin adds and removes them. `synced` re-seeds that state from the
	// server whenever a save (or any other action) sends a fresh copy.
	let synced = data.benefits;
	let benefitRows = $state(data.benefits.map((b) => ({ ...blankBenefit(), ...b })));
	$effect(() => {
		if (data.benefits !== synced) {
			synced = data.benefits;
			benefitRows = data.benefits.map((b) => ({ ...blankBenefit(), ...b }));
		}
	});
</script>

<Seo
	title="Admin dashboard"
	description="Manage members, submissions and content."
	noindex={true}
/>

<section class="section admin">
	<div class="container">
		<header class="page-head">
			<div>
				<h1>Admin dashboard</h1>
			</div>
		</header>

		<FormFeedback {form} />

		<div class="tabs" role="tablist" aria-label="Admin sections">
			{#each tabs as t (t.id)}
				<button
					role="tab"
					aria-selected={tab === t.id}
					class="tab"
					class:active={tab === t.id}
					onclick={() => (tab = t.id)}
				>
					{t.label}
				</button>
			{/each}
		</div>

		<!-- OVERVIEW -->
		{#if tab === 'overview'}
			<div class="metrics">
				<div class="card metric">
					<span class="m-num">{d.memberCounts.total}</span><span class="muted">Members</span>
				</div>
				<div class="card metric">
					<span class="m-num">{d.memberCounts.listed}</span><span class="muted">Listed</span>
				</div>
				<div class="card metric">
					<span class="m-num">{d.memberCounts.featured}</span><span class="muted"
						>Featured members</span
					>
				</div>
				<div class="card metric">
					<span class="m-num">{d.submissionCounts.total}</span><span class="muted">Submissions</span
					>
				</div>
				<div class="card metric">
					<span class="m-num">{d.submissionCounts.pending}</span><span class="muted"
						>Pending writing</span
					>
				</div>
				<div class="card metric">
					<span class="m-num">{d.submissionCounts.rejected}</span><span class="muted"
						>Unlisted writing</span
					>
				</div>
				<div class="card metric">
					<span class="m-num">{d.submissionCounts.featured}</span><span class="muted"
						>Featured writing</span
					>
				</div>
				<div class="card metric">
					<span class="m-num">{d.rewardStats.badges_awarded}</span><span class="muted"
						>Seals earned</span
					>
				</div>
				<div class="card metric">
					<span class="m-num">{d.feedbackCounts.new}</span><span class="muted">New feedback</span>
				</div>
			</div>
			<div class="grid grid-2" style="margin-top:1.5rem">
				<div class="card">
					<h3>At a glance</h3>
					<ul class="bullets">
						<li><strong>{d.queues.pending}</strong> members awaiting review</li>
						<li><strong>{d.submissionCounts.pending}</strong> submissions awaiting approval</li>
						<li><strong>{d.submissionCounts.rejected}</strong> submissions currently unlisted</li>
						<li><strong>{d.feedbackCounts.new}</strong> feedback notes awaiting review</li>
					</ul>
				</div>
				<div class="card">
					<h3>Quick links</h3>
					<div class="quick">
						<button class="btn btn-secondary btn-sm" onclick={() => (tab = 'submissions')}
							>Moderate submissions</button
						>
						<button class="btn btn-secondary btn-sm" onclick={() => (tab = 'members')}
							>Review members</button
						>
						<button class="btn btn-secondary btn-sm" onclick={() => (tab = 'feedback')}
							>Read feedback</button
						>
						<button class="btn btn-secondary btn-sm" onclick={() => (tab = 'content')}
							>Edit homepage</button
						>
					</div>
				</div>
			</div>
		{/if}

		<!-- MEMBERS -->
		{#if tab === 'members'}
			<h2>Member moderation</h2>
			<p class="muted">
				The directory shows approved members with a public profile and at least one approved or
				featured piece of writing.
			</p>
			<TableFilters
				fields={memberFields}
				bind:values={memberFilters}
				bind:search={memberSearch}
				searchLabel="Search members"
				searchPlaceholder="Name or location"
				shown={filteredMembers.length}
				total={d.queues.members.length}
				noun="members"
			/>
			<div class="table-wrap">
				<!-- svelte-ignore a11y_no_redundant_roles (Keep table semantics when rows stack on mobile.) -->
				<table class="data admin-table" role="table">
					<thead role="rowgroup">
						<tr role="row"
							><th role="columnheader" scope="col">Member</th><th role="columnheader" scope="col"
								>Profile</th
							><th role="columnheader" scope="col">Review</th><th role="columnheader" scope="col"
								>Directory</th
							><th role="columnheader" scope="col">Role</th><th role="columnheader" scope="col"
								>Actions</th
							></tr
						>
					</thead>
					<tbody role="rowgroup">
						{#each filteredMembers as m (m.raw_id)}
							<tr role="row">
								<td role="cell">
									<a href={`/members/${m.raw_id}`}>{m.profile.display_name || 'Unnamed member'}</a>
									<div class="muted small">{m.profile.location}</div>
								</td>
								<td role="cell" data-label="Profile"
									><div>
										{#if m.complete}<span class="pill pill-green">Complete</span>{:else}<span
												class="pill pill-gray">Incomplete</span
											>{/if}
										{#if !m.profile.is_public}<span class="pill pill-red">Private</span>{/if}
									</div></td
								>
								<td role="cell" data-label="Review"
									><div>
										<span class="pill {statusClass[m.moderation_status]}">
											{memberStatusLabels[m.moderation_status]}
										</span>
									</div></td
								>
								<td role="cell" data-label="Directory"
									><div>
										{#if m.listed}
											<span class="pill pill-green">Listed</span>
										{:else}
											<span class="pill pill-gray">Unlisted</span>
											{#if m.moderation_status === 'approved' && !m.has_approved_writing}
												<div class="muted small">Awaiting approved writing</div>
											{/if}
										{/if}
										{#if m.profile.is_featured}<div class="muted small">Featured</div>{/if}
									</div></td
								>
								<td role="cell" data-label="Role"
									><div>
										{#if m.is_admin}<span class="pill pill-amber">Admin</span>{:else}<span
												class="muted">Member</span
											>{/if}
									</div></td
								>
								<td role="cell"
									><div class="actions">
										<form method="POST" action="?/moderateMember" use:enhance class="actions">
											<input type="hidden" name="profile_id" value={m.raw_id} />
											{#if m.moderation_status !== 'approved'}
												<button class="btn btn-secondary btn-sm" name="status" value="approved"
													>Approve</button
												>
											{/if}
											{#if m.moderation_status !== 'rejected'}
												<button class="btn btn-danger btn-sm" name="status" value="rejected"
													>Reject</button
												>
											{/if}
											{#if m.moderation_status !== 'pending'}
												<button class="btn btn-ghost btn-sm" name="status" value="pending"
													>Return to review</button
												>
											{/if}
										</form>
										<form method="POST" action="?/featureMember" use:enhance>
											<input type="hidden" name="profile_id" value={m.raw_id} />
											<input
												type="hidden"
												name="featured"
												value={m.profile.is_featured ? 'false' : 'true'}
											/>
											<button class="btn btn-ghost btn-sm" type="submit"
												>{m.profile.is_featured ? 'Unfeature' : 'Feature'}</button
											>
										</form>
										<button
											class="btn btn-ghost btn-sm"
											type="button"
											onclick={() => emailMember(m.user_id)}>Email</button
										>
										{#if m.user_id !== data.currentUserId}
											<form method="POST" action="?/setMemberAdmin" use:enhance>
												<input type="hidden" name="user_id" value={m.user_id} />
												<input
													type="hidden"
													name="make_admin"
													value={m.is_admin ? 'false' : 'true'}
												/>
												<button class="btn btn-ghost btn-sm" type="submit"
													>{m.is_admin ? 'Remove admin' : 'Make admin'}</button
												>
											</form>
										{/if}
									</div></td
								>
							</tr>
						{/each}
						{#if !d.queues.members.length}
							<tr role="row"><td role="cell" colspan="6" class="muted">No members yet.</td></tr>
						{:else if !filteredMembers.length}
							<tr role="row"
								><td role="cell" colspan="6" class="muted">No members match these filters.</td></tr
							>
						{/if}
					</tbody>
				</table>
			</div>
		{/if}

		<!-- SUBMISSIONS -->
		{#if tab === 'submissions'}
			<h2>Submissions</h2>
			<p class="muted">
				New writing arrives as pending and stays off the public site until approved. Approve or
				reject pending pieces; unlist a live piece to hide it again.
			</p>
			{#if d.queues.submissions.length}
				<TableFilters
					fields={submissionFields}
					bind:values={submissionFilters}
					bind:search={submissionSearch}
					searchLabel="Search submissions"
					searchPlaceholder="Title or author"
					shown={filteredSubmissions.length}
					total={d.queues.submissions.length}
					noun="submissions"
				/>
				<div class="table-wrap">
					<!-- svelte-ignore a11y_no_redundant_roles (Keep table semantics when rows stack on mobile.) -->
					<table class="data admin-table" role="table">
						<thead role="rowgroup">
							<tr role="row"
								><th role="columnheader" scope="col">Title</th><th role="columnheader" scope="col"
									>Author</th
								><th role="columnheader" scope="col">Type</th><th role="columnheader" scope="col"
									>Status</th
								><th role="columnheader" scope="col"></th></tr
							>
						</thead>
						<tbody role="rowgroup">
							{#each filteredSubmissions as s (s.id)}
								{@const isPublic = s.status === 'approved' || s.status === 'featured'}
								<tr role="row">
									<td role="cell"><a href={`/writing/${s.id}`}>{s.title}</a></td>
									<td role="cell" data-label="Author"
										><div>{s.author?.display_name ?? 'Unknown'}</div></td
									>
									<td role="cell" data-label="Type"><div>{s.content_type_label}</div></td>
									<td role="cell" data-label="Status"
										><div>
											<span class="pill {statusClass[s.status] ?? 'pill-gray'}">{s.status}</span>
										</div></td
									>
									<td role="cell"
										><div class="actions">
											{#if isPublic}
												<form method="POST" action="?/moderateSubmission" use:enhance>
													<input type="hidden" name="id" value={s.id} />
													<input type="hidden" name="status" value="rejected" />
													<button class="btn btn-secondary btn-sm" type="submit">Unlist</button>
												</form>
											{:else}
												<form method="POST" action="?/moderateSubmission" use:enhance>
													<input type="hidden" name="id" value={s.id} />
													<input type="hidden" name="status" value="approved" />
													<button class="btn btn-secondary btn-sm" type="submit"
														>{s.status === 'pending' ? 'Approve' : 'List'}</button
													>
												</form>
												{#if s.status === 'pending'}
													<form method="POST" action="?/moderateSubmission" use:enhance>
														<input type="hidden" name="id" value={s.id} />
														<input type="hidden" name="status" value="rejected" />
														<button class="btn btn-ghost btn-sm" type="submit">Reject</button>
													</form>
												{/if}
											{/if}
										</div></td
									>
								</tr>
							{/each}
							{#if !filteredSubmissions.length}
								<tr role="row"
									><td role="cell" colspan="5" class="muted">No submissions match these filters.</td
									></tr
								>
							{/if}
						</tbody>
					</table>
				</div>
			{:else}
				<div class="card muted">No submissions yet.</div>
			{/if}
		{/if}

		<!-- FEATURED -->
		{#if tab === 'featured'}
			<h2>Featured writing</h2>
			<p class="muted">Spotlight approved pieces on the homepage.</p>
			<TableFilters
				fields={featuredFields}
				bind:values={featuredFilters}
				bind:search={featuredSearch}
				searchLabel="Search writing"
				searchPlaceholder="Title or author"
				shown={filteredApproved.length}
				total={data.approvedSubmissions.length}
				noun="pieces"
			/>
			<div class="table-wrap">
				<!-- svelte-ignore a11y_no_redundant_roles (Keep table semantics when rows stack on mobile.) -->
				<table class="data admin-table" role="table">
					<thead role="rowgroup"
						><tr role="row"
							><th role="columnheader" scope="col">Title</th><th role="columnheader" scope="col"
								>Author</th
							><th role="columnheader" scope="col">Status</th><th role="columnheader" scope="col"
							></th></tr
						></thead
					>
					<tbody role="rowgroup">
						{#each filteredApproved as s (s.id)}
							<tr role="row">
								<td role="cell"><a href={`/writing/${s.id}`}>{s.title}</a></td>
								<td role="cell" data-label="Author"><div>{s.author?.display_name ?? '-'}</div></td>
								<td role="cell" data-label="Status"
									><div><span class="pill {statusClass[s.status]}">{s.status}</span></div></td
								>
								<td role="cell"
									><div class="actions">
										<form method="POST" action="?/featureSubmission" use:enhance>
											<input type="hidden" name="id" value={s.id} />
											<input
												type="hidden"
												name="featured"
												value={s.status === 'featured' ? 'false' : 'true'}
											/>
											<button class="btn btn-secondary btn-sm" type="submit"
												>{s.status === 'featured' ? 'Unfeature' : 'Feature'}</button
											>
										</form>
									</div></td
								>
							</tr>
						{/each}
						{#if !data.approvedSubmissions.length}
							<tr role="row"
								><td role="cell" colspan="4" class="muted">No approved submissions yet.</td></tr
							>
						{:else if !filteredApproved.length}
							<tr role="row"
								><td role="cell" colspan="4" class="muted">No writing matches these filters.</td
								></tr
							>
						{/if}
					</tbody>
				</table>
			</div>
			<p class="muted" style="margin-top:1rem">
				Spotlight members from the <button class="linklike" onclick={() => (tab = 'members')}
					>Members</button
				> tab.
			</p>
		{/if}

		<!-- FEEDBACK -->
		{#if tab === 'feedback'}
			<h2>Member feedback</h2>
			<p class="muted">
				Notes sent through the feedback form: bugs, ideas and questions from members.
			</p>
			{#if d.queues.feedback.length}
				<TableFilters
					fields={feedbackFields}
					bind:values={feedbackFilters}
					bind:search={feedbackSearch}
					searchLabel="Search feedback"
					searchPlaceholder="Note, member, email or page"
					shown={filteredFeedback.length}
					total={d.queues.feedback.length}
					noun="notes"
				/>
				<div class="table-wrap">
					<!-- svelte-ignore a11y_no_redundant_roles (Keep table semantics when rows stack on mobile.) -->
					<table class="data admin-table" role="table">
						<thead role="rowgroup">
							<tr
								><th role="columnheader" scope="col">Received</th><th
									role="columnheader"
									scope="col">From</th
								><th role="columnheader" scope="col">About</th><th role="columnheader" scope="col"
									>Note</th
								><th role="columnheader" scope="col">Status</th><th></th></tr
							>
						</thead>
						<tbody role="rowgroup">
							{#each filteredFeedback as f (f.id)}
								<tr role="row">
									<td role="cell" class="small">{formatDate(f.created_at)}</td>
									<td role="cell" data-label="From"
										><div>
											{#if f.author}
												<a href={`/members/${f.author.profile_id}`}>{f.author.display_name}</a>
											{:else}
												<span class="muted">Unknown</span>
											{/if}
											{#if f.email}<div class="muted small">{f.email}</div>{/if}
										</div></td
									>
									<td role="cell" data-label="About"
										><div><span class="pill pill-gray">{f.category_label}</span></div></td
									>
									<td role="cell" data-label="Note" class="fb-note"
										><div>
											{f.message}
											{#if f.page}<div class="muted small">Where: {f.page}</div>{/if}
											{#if f.attachment_url}
												<div class="small">
													<a href={f.attachment_url} target="_blank" rel="noopener noreferrer"
														>View attachment ↗</a
													>
												</div>
											{/if}
										</div></td
									>
									<td role="cell" data-label="Status"
										><div>
											<span class="pill {feedbackStatusClass[f.status] ?? 'pill-gray'}"
												>{f.status}</span
											>
										</div></td
									>
									<td role="cell"
										><div class="actions">
											{#if f.status === 'new'}
												<form method="POST" action="?/setFeedbackStatus" use:enhance>
													<input type="hidden" name="id" value={f.id} />
													<input type="hidden" name="status" value="reviewed" />
													<button class="btn btn-secondary btn-sm" type="submit"
														>Mark reviewed</button
													>
												</form>
											{/if}
											{#if f.status !== 'resolved'}
												<form method="POST" action="?/setFeedbackStatus" use:enhance>
													<input type="hidden" name="id" value={f.id} />
													<input type="hidden" name="status" value="resolved" />
													<button class="btn btn-ghost btn-sm" type="submit">Resolve</button>
												</form>
											{:else}
												<form method="POST" action="?/setFeedbackStatus" use:enhance>
													<input type="hidden" name="id" value={f.id} />
													<input type="hidden" name="status" value="new" />
													<button class="btn btn-ghost btn-sm" type="submit">Reopen</button>
												</form>
											{/if}
										</div></td
									>
								</tr>
							{/each}
							{#if !filteredFeedback.length}
								<tr role="row"
									><td role="cell" colspan="6" class="muted">No feedback matches these filters.</td
									></tr
								>
							{/if}
						</tbody>
					</table>
				</div>
			{:else}
				<div class="card muted">No feedback yet.</div>
			{/if}
		{/if}

		<!-- MESSAGES -->
		{#if tab === 'messages'}
			<h2>Messages</h2>
			<p class="muted">
				Replies go to {data.messaging.replyTo}. Member emails copy {data.messaging.cc}.
			</p>
			<form
				method="POST"
				action="?/sendMessage"
				class="grid grid-2 msg-grid"
				use:enhance={({ action, cancel }) => {
					const preview = action.searchParams.has('/sendMessagePreview');
					if (
						sending ||
						(!preview &&
							activeAudience &&
							!confirm(
								`Send this email to ${recipientCount} members in “${activeAudience.label}”?`
							))
					) {
						cancel();
						return;
					}
					sending = preview ? 'preview' : 'members';
					return async ({ result, update }) => {
						try {
							await update({ reset: false });
							if (!preview && result.type === 'success') {
								messageSubject = '';
								messageBody = '';
								selected.clear();
							}
						} finally {
							sending = '';
						}
					};
				}}
			>
				<div class="card msg-audience">
					<label for="msg-audience">Send to</label>
					<select id="msg-audience" name="audience" bind:value={audience}>
						<option value="selected">Selected members ({selected.size})</option>
						{#each audienceOptions as preset (preset.value)}
							<option value={preset.value}>{preset.label} ({preset.members.length})</option>
						{/each}
					</select>
				</div>

				<div class="card recipients">
					<h3>{audience === 'selected' ? 'Choose members' : 'Audience preview'}</h3>
					<div class="field">
						<label for="msg-filter">Find</label>
						<input
							id="msg-filter"
							type="search"
							placeholder="Name or email"
							bind:value={recipientFilter}
						/>
					</div>
					{#if audience === 'selected'}
						<div class="actions">
							<button
								class="btn btn-secondary btn-sm"
								type="button"
								onclick={selectVisible}
								disabled={!visibleRecipients.length}>Select shown</button
							>
							<button
								class="btn btn-ghost btn-sm"
								type="button"
								onclick={() => selected.clear()}
								disabled={!selected.size}>Clear selection</button
							>
						</div>
					{/if}
					<ul class="recipient-list">
						{#each visibleRecipients as r (r.user_id)}
							<li>
								{#snippet recipientDetails()}
									<span class="recipient-name">{r.display_name || 'Unnamed member'}</span>
									<span class="muted small">{r.email}</span>
									{#if r.status === 'suspended'}<span class="pill pill-red">Suspended</span>{/if}
									{#if r.role === 'admin'}<span class="pill pill-amber">Admin</span>{/if}
								{/snippet}
								{#if audience === 'selected'}
									<label class="recipient">
										<input
											type="checkbox"
											checked={selected.has(r.user_id)}
											onchange={() => toggleRecipient(r.user_id)}
										/>
										{@render recipientDetails()}
									</label>
								{:else}
									<div class="recipient">{@render recipientDetails()}</div>
								{/if}
							</li>
						{/each}
						{#if !visibleRecipients.length}<li class="muted">No members match.</li>{/if}
					</ul>
				</div>

				<div class="card stack msg-compose">
					<h3>Compose</h3>
					{#if audience === 'selected'}
						{#each [...selected] as id (id)}
							<input type="hidden" name="user_id" value={id} />
						{/each}
					{/if}
					<div class="field">
						<label for="msg-subject">Subject</label>
						<input
							id="msg-subject"
							name="subject"
							type="text"
							required
							maxlength="200"
							bind:value={messageSubject}
						/>
					</div>
					<div class="field">
						<label for="msg-body">Message</label>
						<textarea
							id="msg-body"
							name="body"
							rows="8"
							required
							maxlength="10000"
							bind:value={messageBody}></textarea>
						<p class="hint">Use blank lines for new paragraphs. Web addresses become links.</p>
					</div>
					<div class="actions">
						<button
							class="btn btn-primary btn-sm"
							type="submit"
							disabled={!!sending || !recipientCount}
						>
							{sending === 'members'
								? 'Sending…'
								: `Send to ${recipientCount} member${recipientCount === 1 ? '' : 's'}`}
						</button>
						<button
							class="btn btn-secondary btn-sm"
							type="submit"
							formaction="?/sendMessagePreview"
							aria-describedby="msg-preview-recipient"
							disabled={!!sending}
						>
							{sending === 'preview' ? 'Sending preview…' : 'Send preview'}
						</button>
					</div>
					<p id="msg-preview-recipient" class="muted small">
						Preview goes to {data.messaging.previewTo}.
					</p>
				</div>
			</form>

			<h3 class="msg-section">Welcome email</h3>
			<p class="muted">
				Sent automatically the first time someone signs up. It asks new members to reply with a few
				words about themselves.
			</p>
			<form
				method="POST"
				action="?/saveWelcomeEmail"
				class="card stack"
				use:enhance={() =>
					async ({ update }) => {
						await update({ reset: false });
					}}
			>
				<div class="field">
					<label for="welcome-subject">Subject</label>
					<input
						id="welcome-subject"
						name="subject"
						type="text"
						value={data.welcomeEmail.subject}
						required
						maxlength="200"
					/>
				</div>
				<div class="field">
					<label for="welcome-body">Message</label>
					<textarea id="welcome-body" name="body" rows="12" required maxlength="10000"
						>{data.welcomeEmail.body}</textarea
					>
				</div>
				<button class="btn btn-secondary btn-sm" type="submit">Save welcome email</button>
			</form>

			<h3 class="msg-section">Recent emails</h3>
			{#if data.recentMessages.length}
				<div class="table-wrap">
					<!-- svelte-ignore a11y_no_redundant_roles (Keep table semantics when rows stack on mobile.) -->
					<table class="data admin-table" role="table">
						<thead role="rowgroup">
							<tr
								><th role="columnheader" scope="col">Sent</th><th role="columnheader" scope="col"
									>Subject</th
								><th role="columnheader" scope="col">Recipients</th><th
									role="columnheader"
									scope="col">Status</th
								><th role="columnheader" scope="col">Delivered</th></tr
							>
						</thead>
						<tbody role="rowgroup">
							{#each data.recentMessages as m (m.id)}
								<tr role="row">
									<td role="cell" data-label="Sent" class="small"
										><div>{formatDateTime(m.created_at)}</div></td
									>
									<td role="cell" class="email-subject">{m.subject}</td>
									<td role="cell" data-label="Recipients"><div>{m.recipients}</div></td>
									<td role="cell" data-label="Status"
										><div>
											<span class="pill {messageStatusClass[m.status] ?? 'pill-gray'}"
												>{m.status}</span
											>
											{#if m.delivery_errors.length}
												<div class="muted small msg-errors">{m.delivery_errors.join('; ')}</div>
											{/if}
										</div></td
									>
									<td role="cell" data-label="Delivered"><div>{m.delivered_total}</div></td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{:else}
				<div class="card muted">No emails sent yet.</div>
			{/if}
		{/if}

		<!-- CONTENT -->
		{#if tab === 'content'}
			<h2>Site content</h2>
			<p class="muted">Edit the public homepage copy and the Luma calendar link.</p>
			<div class="stack">
				{#each data.editableSettings as setting (setting.key)}
					<form method="POST" action="?/saveSetting" use:enhance class="card setting">
						<input type="hidden" name="key" value={setting.key} />
						<label for={`s-${setting.key}`}>{setting.label}</label>
						{#if setting.type === 'textarea'}
							<textarea id={`s-${setting.key}`} name="value" rows="3"
								>{data.settings[setting.key] ?? ''}</textarea
							>
						{:else}
							<input
								id={`s-${setting.key}`}
								name="value"
								type="text"
								value={data.settings[setting.key] ?? ''}
							/>
						{/if}
						<button class="btn btn-secondary btn-sm" type="submit">Save</button>
					</form>
				{/each}
			</div>

			<h3 class="benefits-head">Benefits</h3>
			<p class="muted">
				The ledger of what the room is and how it runs, shown on the homepage in this order.
			</p>
			<form method="POST" action="?/saveBenefits" use:enhance class="card stack">
				{#each benefitRows as row, i (i)}
					<div class="benefit">
						<input type="hidden" name="icon" value={row.icon} />
						<div class="field">
							<label for={`b-title-${i}`}>Title</label>
							<input id={`b-title-${i}`} name="title" type="text" bind:value={row.title} />
						</div>
						<div class="field">
							<label for={`b-body-${i}`}>Body</label>
							<textarea id={`b-body-${i}`} name="body" rows="2" bind:value={row.body}></textarea>
						</div>
						<button
							class="btn btn-danger btn-sm"
							type="button"
							onclick={() => benefitRows.splice(i, 1)}>Remove</button
						>
					</div>
				{/each}
				{#if !benefitRows.length}
					<p class="muted">No benefits yet.</p>
				{/if}
				<div class="btns">
					<button
						class="btn btn-secondary btn-sm"
						type="button"
						onclick={() => benefitRows.push(blankBenefit())}>Add benefit</button
					>
					<button class="btn btn-primary btn-sm" type="submit">Save benefits</button>
				</div>
			</form>
		{/if}

		<!-- EVENTS -->
		{#if tab === 'events'}
			<h2>Events</h2>
			<div class="grid grid-2">
				<form method="POST" action="?/createEvent" use:enhance class="card stack">
					<h3>Add an event</h3>
					<p class="muted small">Dates and times are in IST (Asia/Kolkata).</p>
					<div class="field">
						<label for="e-title">Title</label><input
							id="e-title"
							name="title"
							type="text"
							required
						/>
					</div>
					<div class="field">
						<label for="e-start">Starts</label><input
							id="e-start"
							name="start_at"
							type="datetime-local"
						/>
					</div>
					<div class="field">
						<label for="e-end">Ends</label><input id="e-end" name="end_at" type="datetime-local" />
					</div>
					<div class="field">
						<label for="e-loc">Location</label><input
							id="e-loc"
							name="location"
							type="text"
							placeholder="Venue or Online"
						/>
					</div>
					<div class="field">
						<label for="e-url">Luma / registration URL</label><input
							id="e-url"
							name="external_url"
							type="url"
							placeholder="https://lu.ma/…"
						/>
					</div>
					<div class="field">
						<label for="e-desc">Description</label><textarea id="e-desc" name="description" rows="2"
						></textarea>
					</div>
					<button class="btn btn-primary btn-sm" type="submit">Add event</button>
				</form>
				<div>
					<h3>Scheduled</h3>
					<ul class="event-list">
						{#each data.events as e (e.id)}
							<li class="card" class:editing={editingId === e.id}>
								{#if editingId === e.id}
									<form
										method="POST"
										action="?/updateEvent"
										class="stack edit-event"
										use:enhance={() =>
											async ({ result, update }) => {
												await update({ reset: false });
												if (result.type === 'success') editingId = null;
											}}
									>
										<input type="hidden" name="id" value={e.id} />
										<input type="hidden" name="source" value={e.source} />
										<div class="field">
											<label for={`edit-title-${e.id}`}>Title</label>
											<input
												id={`edit-title-${e.id}`}
												name="title"
												type="text"
												value={e.title}
												required
											/>
										</div>
										<div class="field">
											<label for={`edit-start-${e.id}`}>Starts</label>
											<input
												id={`edit-start-${e.id}`}
												name="start_at"
												type="datetime-local"
												value={toDateTimeLocal(e.start_at)}
											/>
										</div>
										<div class="field">
											<label for={`edit-end-${e.id}`}>Ends</label>
											<input
												id={`edit-end-${e.id}`}
												name="end_at"
												type="datetime-local"
												value={toDateTimeLocal(e.end_at)}
											/>
										</div>
										<div class="field">
											<label for={`edit-loc-${e.id}`}>Location</label>
											<input
												id={`edit-loc-${e.id}`}
												name="location"
												type="text"
												value={e.location}
											/>
										</div>
										<div class="field">
											<label for={`edit-url-${e.id}`}>Luma / registration URL</label>
											<input
												id={`edit-url-${e.id}`}
												name="external_url"
												type="url"
												value={e.external_url}
											/>
										</div>
										<div class="field">
											<label for={`edit-desc-${e.id}`}>Description</label>
											<textarea id={`edit-desc-${e.id}`} name="description" rows="2"
												>{e.description}</textarea
											>
										</div>
										<div class="btns">
											<button class="btn btn-primary btn-sm" type="submit">Save changes</button>
											<button
												class="btn btn-secondary btn-sm"
												type="button"
												onclick={() => (editingId = null)}>Cancel</button
											>
										</div>
									</form>
								{:else}
									<div>
										<strong>{e.title}</strong>
										<div class="muted small">
											{e.start_at ? formatDate(e.start_at) : 'No date'} · {e.location || '-'}
											{#if e.status}· {eventStatusLabel[e.status]}{/if}
										</div>
									</div>
									<div class="btns">
										<button
											class="btn btn-secondary btn-sm"
											type="button"
											onclick={() => (editingId = e.id)}>Edit</button
										>
										<form method="POST" action="?/deleteEvent" use:enhance>
											<input type="hidden" name="id" value={e.id} />
											<button class="btn btn-danger btn-sm" type="submit">Delete</button>
										</form>
									</div>
								{/if}
							</li>
						{/each}
						{#if !data.events.length}<li class="muted">No events.</li>{/if}
					</ul>
				</div>
			</div>
		{/if}
	</div>
</section>

<style>
	.page-head {
		margin-bottom: 1rem;
	}
	.page-head h1 {
		margin: 0;
	}
	.tabs {
		display: flex;
		gap: 0.3rem;
		flex-wrap: wrap;
		border-bottom: 1px solid var(--border);
		margin-bottom: 1.5rem;
	}
	.tab {
		background: none;
		border: none;
		border-bottom: 2px solid transparent;
		padding: 0.6rem 0.9rem;
		font: inherit;
		font-weight: 600;
		color: var(--muted);
		cursor: pointer;
	}
	.tab:hover {
		color: var(--navy);
	}
	.tab.active {
		color: var(--accent-strong);
		border-bottom-color: var(--accent);
	}
	.metrics {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 140px), 1fr));
		gap: 1rem;
	}
	.metric {
		text-align: center;
		padding: 1.2rem 0.8rem;
	}
	.m-num {
		display: block;
		font-family: var(--font-sans);
		font-size: 1.8rem;
		font-weight: 700;
		color: var(--navy);
	}
	h2 {
		font-size: 1.4rem;
		margin: 0 0 0.4rem;
	}
	h3 {
		font-size: 1.05rem;
		margin: 0 0 0.6rem;
	}
	.bullets {
		margin: 0;
		padding-left: 1.1rem;
		color: var(--muted);
		line-height: 1.9;
	}
	.quick {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.actions {
		display: flex;
		gap: 0.4rem;
		flex-wrap: wrap;
	}
	.actions form {
		margin: 0;
	}
	.small {
		font-size: 0.82rem;
	}
	.fb-note {
		max-width: 420px;
		min-width: 220px;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.setting label {
		margin-bottom: 0.4rem;
	}
	.setting button {
		margin-top: 0.6rem;
	}
	.benefits-head {
		margin-top: 2rem;
	}
	.benefit {
		border-top: 1px solid var(--border);
		padding-top: 1rem;
	}
	.benefit:first-child {
		border-top: none;
		padding-top: 0;
	}
	.benefit .field:last-of-type {
		margin-bottom: 0.6rem;
	}
	.event-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.6rem;
	}
	.event-list li {
		display: flex;
		flex-wrap: wrap;
		overflow-wrap: anywhere;
		justify-content: space-between;
		align-items: center;
		gap: 1rem;
	}
	.event-list li.editing {
		display: block;
	}
	.event-list li.card form {
		margin: 0;
	}
	.event-list .btns {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		align-items: center;
	}
	.edit-event {
		width: 100%;
	}
	.linklike {
		background: none;
		border: none;
		color: var(--accent-strong);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
		padding: 0;
		text-decoration: underline;
	}
	.msg-grid {
		grid-template-areas:
			'audience recipients'
			'compose recipients';
		grid-template-columns: repeat(2, minmax(0, 1fr));
		align-items: start;
	}
	.msg-audience {
		grid-area: audience;
	}
	.msg-compose {
		grid-area: compose;
	}
	.recipients {
		grid-area: recipients;
	}
	.recipient {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin: 0;
		padding: 0.4rem 0;
		border-bottom: 1px solid var(--hairline);
		font-weight: 400;
		font-size: 0.95rem;
		text-transform: none;
		letter-spacing: 0;
		overflow-wrap: anywhere;
	}
	label.recipient {
		cursor: pointer;
	}
	.recipient input {
		flex-shrink: 0;
	}
	.recipient-name {
		font-weight: 600;
	}
	.recipient-list {
		list-style: none;
		margin: 0.6rem 0 0;
		padding: 0;
		max-height: 440px;
		overflow-y: auto;
	}
	.msg-section {
		margin-top: 2rem;
	}
	.admin {
		overflow-wrap: anywhere;
	}
	.admin :global(.grid-2:not(.msg-grid)) {
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr));
	}
	.admin input[type='datetime-local'] {
		min-width: 0;
		max-width: 100%;
	}
	.admin-table td {
		overflow-wrap: anywhere;
	}
	.msg-errors {
		max-width: 320px;
		overflow-wrap: anywhere;
	}
	@media (max-width: 720px) {
		.tabs {
			display: grid;
			grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
		}
		.tab {
			padding-inline: 0.45rem;
			text-align: left;
		}
		.table-wrap {
			overflow: visible;
		}
		.admin-table,
		.admin-table tbody {
			display: block;
			min-width: 0;
		}
		.admin-table thead {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}
		.admin-table tbody tr {
			display: flex;
			flex-direction: column;
			padding: 0.75rem;
			gap: 0.55rem;
		}
		.admin-table tbody tr:nth-child(even) {
			background: var(--paper-shade);
		}
		.admin-table tbody tr + tr {
			border-top: 1px solid var(--rule);
		}
		.admin-table td {
			display: block;
			padding: 0;
			border: 0;
			min-width: 0;
		}
		.admin-table td[data-label] {
			display: grid;
			grid-template-columns: 6rem minmax(0, 1fr);
			align-items: baseline;
			gap: 0.4rem;
		}
		.admin-table td[data-label]::before {
			content: attr(data-label) / '';
			font-size: 0.72rem;
			font-weight: 700;
			color: var(--muted);
		}
		.admin-table td:has(.actions) {
			padding-top: 0.35rem;
		}
		.admin-table .email-subject {
			order: -1;
			font-weight: 700;
		}
		.msg-grid {
			grid-template-areas: 'audience' 'recipients' 'compose';
			grid-template-columns: minmax(0, 1fr);
		}
		.recipient-list {
			max-height: 15rem;
		}
	}
</style>
