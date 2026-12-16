import type { GuideFeatureId } from './userGuideContent';

type Summary = { title: string; changes: string[] };
type Release = { date: string; zh: Summary; en: Summary; guide?: GuideFeatureId };

// Newest first, including the order of releases on the same day. Only publish
// user-visible changes here. Activity records belong in the admin log.
export const releaseNotes: Release[] = [
  {
    date: '2026-12-16',
    zh: { title: 'v0.1.0 測試版上線', changes: [] },
    en: { title: 'v0.1.0 beta launch', changes: [] },
  },
];
