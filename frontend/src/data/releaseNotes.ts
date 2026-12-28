import { guideText } from '../i18n/guide';
import type { GuideFeatureId } from './userGuideContent';

type Summary = { title: string; changes: string[] };
type Release = { date: string; zh: Summary; en: Summary; guide?: GuideFeatureId };

// Newest first, including the order of releases on the same day. Only publish
// user-visible changes here. Activity records belong in the admin log.
export const releaseNotes: Release[] = [
  {
    date: '2026-12-28',
    zh: { title: guideText('zh','release.v091'), changes: [guideText('zh','release.queue')] },
    en: { title: guideText('en','release.v091'), changes: [guideText('en','release.queue')] },
  },
  {
    date: '2026-12-28',
    zh: { title: guideText('zh','release.v090'), changes: [guideText('zh','release.drill'), guideText('zh','release.resume')] },
    en: { title: guideText('en','release.v090'), changes: [guideText('en','release.drill'), guideText('en','release.resume')] },
  },
  {
    date: '2026-12-28',
    zh: { title: guideText('zh','release.v080'), changes: [guideText('zh','release.rackSpace'), guideText('zh','release.wiring')] },
    en: { title: guideText('en','release.v080'), changes: [guideText('en','release.rackSpace'), guideText('en','release.wiring')] },
  },
  {
    date: '2026-12-28',
    zh: { title: guideText('zh','release.v070'), changes: [guideText('zh','release.daily'), guideText('zh','release.preferences')] },
    en: { title: guideText('en','release.v070'), changes: [guideText('en','release.daily'), guideText('en','release.preferences')] },
  },
  {
    date: '2026-12-28',
    zh: { title: guideText('zh','release.v060'), changes: [guideText('zh','release.monitoring'), guideText('zh','release.placement')] },
    en: { title: guideText('en','release.v060'), changes: [guideText('en','release.monitoring'), guideText('en','release.placement')] },
  },
  {
    date: '2026-12-28',
    zh: { title: guideText('zh','release.v050'), changes: [guideText('zh','release.diagnosis')] },
    en: { title: guideText('en','release.v050'), changes: [guideText('en','release.diagnosis')] },
  },
  {
    date: '2026-12-28',
    zh: { title: guideText('zh', 'release.v040'), changes: [guideText('zh', 'release.analysis')] },
    en: { title: guideText('en', 'release.v040'), changes: [guideText('en', 'release.analysis')] },
  },
  {
    date: '2026-12-28',
    zh: { title: guideText('zh', 'release.v030'), changes: [guideText('zh', 'release.inspections')] },
    en: { title: guideText('en', 'release.v030'), changes: [guideText('en', 'release.inspections')] },
  },
  {
    date: '2026-12-28',
    zh: { title: guideText('zh', 'release.v020'), changes: [guideText('zh', 'release.sharedGeometry')] },
    en: { title: guideText('en', 'release.v020'), changes: [guideText('en', 'release.sharedGeometry')] },
  },
  {
    date: '2026-12-16',
    zh: { title: guideText('zh', 'release.beta'), changes: [] },
    en: { title: guideText('en', 'release.beta'), changes: [] },
  },
];
