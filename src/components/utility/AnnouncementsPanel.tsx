import React from 'react';
import { ANNOUNCEMENTS, type Announcement } from '../../data/announcements';

const formatDate = (date: string): string =>
  new Intl.DateTimeFormat('en', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(date));

const AnnouncementsPanel: React.FC<{ items?: readonly Announcement[] }> = ({ items = ANNOUNCEMENTS }) => (
  items.length === 0 ? (
    <section className="utility-card">
      <h2>No announcements</h2>
      <p>We post here only for major news, such as online multiplayer, a new game mode, or a change to accounts or service.</p>
    </section>
  ) : (
    <>
      {items.map(item => (
        <article className="utility-card" key={item.id}>
          <time dateTime={item.date}>{formatDate(item.date)}</time>
          <h2>{item.title}</h2>
          <h3>What changed</h3>
          <p>{item.whatChanged}</p>
          <h3>What you can do now</h3>
          <p>{item.whatYouCanDo}</p>
        </article>
      ))}
    </>
  )
);

export default AnnouncementsPanel;
