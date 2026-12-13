/**
 * Announcements are for news that changes what players can do: online
 * multiplayer, a major mode or feature, a real GitHub star milestone, or a
 * service or account change. Minor updates do not belong here.
 *
 * Leave the list empty when nothing qualifies. Newest first.
 */
export interface Announcement {
  id: string;
  /** ISO date, e.g. 2027-01-31. */
  date: string;
  title: string;
  whatChanged: string;
  whatYouCanDo: string;
}

export const ANNOUNCEMENTS: readonly Announcement[] = [];
