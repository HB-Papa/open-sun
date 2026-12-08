import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRights } from '../lib/rights.ts';
import { applyCrossrefRights, crossrefLicense, rightsFrom, spdxFromUrl } from '../scripts/update-agent-rights.mjs';

const NOW = new Date('2026-12-07T00:00:00Z');
const BY = 'http://creativecommons.org/licenses/by/4.0/';

/** An OpenAlex-style candidate before the Crossref lookup. */
const candidate = (over: Record<string, unknown> = {}) => ({
  source: 'OpenAlex',
  doi: '10.1234/abc',
  url: 'https://doi.org/10.1234/ABC',
  rights: rightsFrom(undefined, 'OpenAlex lists "cc-by" without a version.'),
  version: undefined,
  ...over,
});
const work = (license: object[], type = 'journal-article') => ({ type, license });

test('spdxFromUrl maps only 4.0 licenses and CC0', () => {
  assert.equal(spdxFromUrl(BY), 'CC-BY-4.0');
  assert.equal(spdxFromUrl('https://creativecommons.org/licenses/by-nc-nd/4.0/legalcode'), 'CC-BY-NC-ND-4.0');
  assert.equal(spdxFromUrl('https://creativecommons.org/publicdomain/zero/1.0/'), 'CC0-1.0');
  assert.equal(spdxFromUrl('https://creativecommons.org/licenses/by/3.0/'), undefined);
});

test('crossrefLicense prefers the version of record and skips tdm and future licenses', () => {
  const lic = crossrefLicense(
    work([
      { URL: 'https://creativecommons.org/licenses/by-nc/4.0/', 'content-version': 'unspecified' },
      { URL: 'https://www.elsevier.com/tdm/userlicense/1.0/', 'content-version': 'tdm' },
      { URL: BY, 'content-version': 'vor' },
    ]),
    NOW,
  );
  assert.deepEqual(lic, { url: BY, contentVersion: 'vor' });
  assert.equal(crossrefLicense(work([{ URL: BY, 'content-version': 'tdm' }]), NOW), undefined);
  assert.equal(crossrefLicense(work([{ URL: BY, 'content-version': 'vor', start: { 'date-time': '2027-06-01T00:00:00Z' } }]), NOW), undefined);
  assert.equal(crossrefLicense(undefined, NOW), undefined);
});

test('a vor license from Crossref gives an OpenAlex item its license and VoR', () => {
  const out = applyCrossrefRights(candidate(), work([{ URL: BY, 'content-version': 'vor' }]), NOW);
  assert.deepEqual(out.rights, { license: 'CC-BY-4.0', rights_status: 'open-license' });
  assert.equal(out.version, 'VoR');
  assert.doesNotThrow(() => parseRights({ ...out.rights, version: out.version }, 'test'));
});

test('an unspecified license is used, but does not say which version the copy is', () => {
  const out = applyCrossrefRights(candidate({ source: 'DOAJ' }), work([{ URL: BY, 'content-version': 'unspecified' }]), NOW);
  assert.equal(out.rights.license, 'CC-BY-4.0');
  assert.equal(out.version, undefined);
});

test('version is only set for journal articles and never overrides a known one', () => {
  assert.equal(applyCrossrefRights(candidate(), work([{ URL: BY, 'content-version': 'vor' }], 'book-chapter'), NOW).version, undefined);
  assert.equal(applyCrossrefRights(candidate({ version: 'AM' }), work([{ URL: BY, 'content-version': 'vor' }]), NOW).version, 'AM');
});

// Springer Nature and Oxford register the CC license of open access articles as "am" and "tdm" only.
const published = { 'date-parts': [[2026, 11, 27]] };
const amFrom = (date: string) => ({ URL: 'https://creativecommons.org/licenses/by-nc-nd/4.0', 'content-version': 'am', start: { 'date-time': date } });

test('an accepted-manuscript license open from publication is used, without a version', () => {
  const w = { type: 'journal-article', published, license: [{ ...amFrom('2026-11-27T00:00:00Z'), 'content-version': 'tdm' }, amFrom('2026-11-27T00:00:00Z')] };
  const out = applyCrossrefRights(candidate(), w, NOW);
  assert.deepEqual(out.rights, { license: 'CC-BY-NC-ND-4.0', rights_status: 'open-license' });
  assert.equal(out.version, undefined);
});

test('an accepted-manuscript license after an embargo, or with no dates, is not used', () => {
  // A paywalled article whose author manuscript opens a year later.
  const embargoed = { type: 'journal-article', published: { 'date-parts': [[2025, 11, 1]] }, license: [amFrom('2026-11-01T00:00:00Z')] };
  assert.equal(crossrefLicense(embargoed, NOW), undefined);
  const c = candidate();
  assert.equal(applyCrossrefRights(c, embargoed, NOW), c);
  assert.equal(crossrefLicense({ type: 'journal-article', license: [amFrom('2026-11-27T00:00:00Z')] }, NOW), undefined);
  assert.equal(crossrefLicense({ type: 'journal-article', published, license: [{ URL: BY, 'content-version': 'am' }] }, NOW), undefined);
});

test('a pre-4.0 license stays none with a note naming it', () => {
  const out = applyCrossrefRights(candidate(), work([{ URL: 'https://creativecommons.org/licenses/by/3.0/', 'content-version': 'vor' }]), NOW);
  assert.equal(out.rights.license, 'none');
  assert.match(out.rights.access_note, /by\/3\.0/);
  assert.equal(out.version, undefined);
});

test('the fallback stays when Crossref has nothing, or the item does not link to its DOI', () => {
  const c = candidate();
  assert.equal(applyCrossrefRights(c, undefined, NOW), c);
  assert.equal(applyCrossrefRights(c, work([]), NOW), c);
  const elsewhere = candidate({ url: 'https://repository.example.org/123' });
  assert.equal(applyCrossrefRights(elsewhere, work([{ URL: BY, 'content-version': 'vor' }]), NOW), elsewhere);
  const licensed = candidate({ rights: { license: 'CC-BY-SA-4.0', rights_status: 'open-license' } });
  assert.equal(applyCrossrefRights(licensed, work([{ URL: BY, 'content-version': 'vor' }]), NOW), licensed);
});
