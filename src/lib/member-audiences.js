export const MEMBER_EMAIL_AUDIENCES = [
	{ value: 'all', label: 'All members', matches: () => true },
	{ value: 'unlisted', label: 'Outside the public directory', matches: (member) => !member.listed },
	{ value: 'incomplete', label: 'Incomplete profiles', matches: (member) => !member.complete },
	{
		value: 'approved_without_writing',
		label: 'Approved members with no submissions',
		matches: (member) => member.moderation_status === 'approved' && !member.has_submission
	}
];

export function membersInAudience(members, audience) {
	return members.filter((member) => member.status !== 'suspended' && audience.matches(member));
}
