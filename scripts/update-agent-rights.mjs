// Rights helpers for scripts/update-agent.mjs, kept in their own module so tests can import them
// without running a search. See "Rights and access" in docs/metadata/application-profile.md.
//
// A license is written only when a harvester gives a creativecommons.org URL that names the version,
// because a bare "cc-by" could be any version. Everything else is marked for a person to check.

/** A creativecommons.org URL -> an SPDX identifier, for 4.0 licenses and CC0 1.0 only. */
export function spdxFromUrl(url) {
  const s = String(url || '').toLowerCase().replace(/^http:/, 'https:');
  if (/^https:\/\/creativecommons\.org\/publicdomain\/zero\/1\.0(\/|$)/.test(s)) return 'CC0-1.0';
  const m = s.match(/^https:\/\/creativecommons\.org\/licenses\/(by(?:-nc)?(?:-sa|-nd)?)\/4\.0(\/|$)/);
  return m ? `CC-${m[1].toUpperCase()}-4.0` : undefined;
}

/** The rights fields for a license URL, or "none" with a note saying what needs checking. */
export function rightsFrom(url, why) {
  const license = spdxFromUrl(url);
  if (license) return { license, rights_status: license === 'CC0-1.0' ? 'public-domain' : 'open-license' };
  return { license: 'none', rights_status: 'in-copyright-free-to-read', access_note: `Needs checking: ${why}` };
}

export const sameUrl = (a, b) =>
  !!a && !!b && String(a).toLowerCase().replace(/^http:/, 'https:') === String(b).toLowerCase().replace(/^http:/, 'https:');

/** Crossref content versions in order of preference. "tdm" (text mining) licenses never count. */
const CONTENT_VERSIONS = ['vor', 'unspecified', 'am'];

/** Days a license may start after publication and still count as open from publication. */
const EMBARGO_DAYS = 60;

/** A Crossref date object ({ 'date-parts': [[y, m, d]] }) -> Date, or undefined. */
function crossrefDate(d) {
  const [y, m = 1, day = 1] = d?.['date-parts']?.[0] ?? [];
  return y ? new Date(Date.UTC(y, m - 1, day)) : undefined;
}

/**
 * The Creative Commons license in a Crossref work record, preferring the one for the version of record.
 * Licenses that start in the future are ignored. An accepted-manuscript ("am") license counts only when it
 * starts within EMBARGO_DAYS of publication: open access publishers such as Springer Nature and Oxford
 * register their CC license this way, while a later start means a green open access embargo on a
 * paywalled article (common at Elsevier). Returns { url, contentVersion } or undefined.
 */
export function crossrefLicense(work, now = new Date()) {
  const published = crossrefDate(work?.published) ?? crossrefDate(work?.issued);
  const live = (work?.license || []).filter((l) => {
    if (!/creativecommons\.org/i.test(l.URL || '')) return false;
    const start = l.start?.['date-time'] ? new Date(l.start['date-time']) : undefined;
    if (start && start > now) return false;
    if (l['content-version'] === 'am') {
      if (!start || !published) return false;
      if (start.getTime() - published.getTime() > EMBARGO_DAYS * 86400000) return false;
    }
    return true;
  });
  for (const v of CONTENT_VERSIONS) {
    const l = live.find((x) => x['content-version'] === v);
    if (l) return { url: l.URL, contentVersion: v };
  }
  return undefined;
}

/**
 * Fill in the license of an OpenAlex or DOAJ candidate from its Crossref record (GET /works/{doi}).
 * Returns the candidate unchanged when it already has a license, has no DOI, does not link to its DOI,
 * or Crossref has no Creative Commons license for it, so the "Needs checking:" note stays.
 *
 * The file links to https://doi.org/{doi}, the publisher's copy. A license that Crossref states for the
 * "vor", for no version ("unspecified"), or for an "am" that was open from publication (see crossrefLicense)
 * is written. `version: VoR` is set only for a journal article whose license Crossref states for the "vor";
 * the other two say nothing about which copy the license was registered for, so version is left out.
 */
export function applyCrossrefRights(c, work, now = new Date()) {
  if (!c.doi || c.rights?.license !== 'none' || !work) return c;
  if (!sameUrl(c.url, `https://doi.org/${c.doi}`)) return c;
  const lic = crossrefLicense(work, now);
  if (!lic) return c;
  const rights = rightsFrom(lic.url, `Crossref lists ${lic.url}, which is not a 4.0 license or CC0.`);
  const version = c.version ?? (rights.license !== 'none' && lic.contentVersion === 'vor' && work.type === 'journal-article' ? 'VoR' : undefined);
  return { ...c, rights, version };
}
