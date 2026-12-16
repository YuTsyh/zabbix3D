import { releaseNotes } from './releaseNotes';
import { describe, expect, test } from 'vitest';
import {
  DEFAULT_GUIDE_FEATURES,
  mergeGuideFeatures,
  type GuideOverridesMap,
} from './userGuideContent';

describe('user guide content', () => {
  test('has both modes and bullet points on every feature', () => {
    const view = DEFAULT_GUIDE_FEATURES.filter((f) => f.mode === 'view');
    const edit = DEFAULT_GUIDE_FEATURES.filter((f) => f.mode === 'edit');
    expect(view.length).toBeGreaterThanOrEqual(12);
    expect(edit.length).toBeGreaterThanOrEqual(8);
    for (const f of DEFAULT_GUIDE_FEATURES) {
      expect(f.pointsZh.length).toBeGreaterThanOrEqual(2);
      expect(f.pointsEn.length).toBeGreaterThanOrEqual(2);
      expect(f.titleZh.length).toBeGreaterThan(0);
    }
  });

  test('updates are newest first, bilingual and link only to public view topics', () => {
    const dates = releaseNotes.map(r => r.date);
    expect(dates.length).toBeGreaterThan(0);
    expect(dates).toEqual([...dates].sort().reverse());
    for (const note of releaseNotes) {
      expect(new Date(note.date).toISOString().slice(0, 10)).toBe(note.date);
      for (const lang of ['zh', 'en'] as const) {
        expect(note[lang].title.trim()).toBeTruthy();
        for (const item of note[lang].changes) expect(item.trim()).toBeTruthy();
      }
      if (note.guide) {
        expect(DEFAULT_GUIDE_FEATURES.some(f => f.id === note.guide && f.mode === 'view' && !f.adminOnly)).toBe(true);
      }
    }
  });

  test('mergeGuideFeatures applies overrides', () => {
    const overrides: GuideOverridesMap = {
      nav3d: {
        titleZh: '自訂旋轉',
        pointsZh: ['一', '二'],
      },
    };
    const merged = mergeGuideFeatures(DEFAULT_GUIDE_FEATURES, overrides);
    const nav = merged.find((f) => f.id === 'nav3d');
    expect(nav?.titleZh).toBe('自訂旋轉');
    expect(nav?.pointsZh).toEqual(['一', '二']);
    expect(nav?.titleEn).toBe('3D navigation');
  });

  test('includes pinned metrics and topology topics', () => {
    const ids = DEFAULT_GUIDE_FEATURES.map((f) => f.id);
    expect(ids).toContain('panelPinned');
    expect(ids).toContain('topo');
    expect(ids).toContain('importExport');
  });
});
