// Find a song's ORIGINAL release: the year (and album) it first came out on, not the year of a
// remaster, a greatest-hits album or a compilation. MusicBrainz allows about 1 request a second.

const clean = s => (s || '')
  .replace(/\s[-–—]\s.*$/, '')
  .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
  .replace(/["\\]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

export const norm = s => (s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f\u0591-\u05c7]/g, '')
  .replace(/[^\p{L}\p{N}]+/gu, '');

// Releases that are not where a song first came out.
const NOT_ORIGINAL = ['compilation', 'live', 'remix', 'dj-mix', 'mixtape/street', 'demo'];
const yearOf = d => { const y = parseInt(String(d || '').slice(0, 4), 10); return Number.isFinite(y) && y > 1900 ? y : null; };

// The earliest original release on MusicBrainz: { year, album } or null.
export async function originalRelease(title, artists) {
  const artist = (artists && artists[0]) || '';
  const q = `recording:"${clean(title)}" AND artist:"${clean(artist)}"`;
  const url = 'https://musicbrainz.org/ws/2/recording?fmt=json&limit=25&query=' + encodeURIComponent(q);
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (res.status === 503 || res.status === 429) {
    const e = new Error('MusicBrainz is busy'); e.retry = true; throw e;
  }
  if (!res.ok) return null;
  const data = await res.json();
  const wantArtist = norm(artist);
  const wantTitle = norm(clean(title));
  let best = null;
  for (const r of data.recordings || []) {
    if ((r.score || 0) < 85) continue;
    if (norm(clean(r.title)) !== wantTitle) continue;
    const credit = norm((r['artist-credit'] || []).map(c => c.name).join(''));
    if (wantArtist && !credit.includes(wantArtist) && !wantArtist.includes(credit)) continue;
    // Look at each release this recording is on, skipping compilations and live albums.
    for (const rel of r.releases || []) {
      const rg = rel['release-group'] || {};
      const secondary = (rg['secondary-types'] || []).map(t => t.toLowerCase());
      if (secondary.some(t => NOT_ORIGINAL.includes(t))) continue;
      if (rg['primary-type'] && !['album', 'single', 'ep'].includes(rg['primary-type'].toLowerCase())) continue;
      const y = yearOf(rel.date);
      if (!y) continue;
      // Prefer the album over a single from the same year, since the game asks for the album.
      const isAlbum = (rg['primary-type'] || '').toLowerCase() === 'album';
      if (!best || y < best.year || (y === best.year && isAlbum && !best.isAlbum)) {
        best = { year: y, album: isAlbum ? rel.title : null, isAlbum };
      }
    }
  }
  return best && { year: best.year, album: best.album };
}

// Second opinion from Spotify itself: the same song by the same artist on a non-compilation
// album, earliest year first. Helps with Hebrew songs that MusicBrainz often lacks.
export async function spotifyOriginal(searchTracks, title, artists) {
  if (!searchTracks) return null;
  const artist = (artists && artists[0]) || '';
  let tracks = [];
  try { tracks = await searchTracks(`track:${clean(title)} artist:${clean(artist)}`); } catch { return null; }
  const wantTitle = norm(clean(title)), wantArtist = norm(artist);
  let best = null;
  for (const t of tracks) {
    if (!t || !t.album || norm(clean(t.name)) !== wantTitle) continue;
    const credit = norm((t.artists || []).map(a => a.name).join(''));
    if (wantArtist && !credit.includes(wantArtist)) continue;
    if (t.album.album_type === 'compilation') continue;
    if (/greatest|best of|hits|collection|anthology|essential|gold|the very best|live|הלהיטים|המיטב|אוסף/i.test(t.album.name)) continue;
    const y = yearOf(t.album.release_date);
    if (y && (!best || y < best.year)) best = { year: y, album: t.album.album_type === 'album' ? t.album.name : null };
  }
  return best;
}

// Both sources together: the earliest original release found, or null.
export async function findOriginal(title, artists, searchTracks) {
  const mb = await originalRelease(title, artists);
  const sp = await spotifyOriginal(searchTracks, title, artists);
  if (!mb) return sp;
  if (!sp) return mb;
  if (sp.year < mb.year) return sp;
  return { year: mb.year, album: mb.album || (sp.year === mb.year ? sp.album : null) };
}

export const sleep = ms => new Promise(r => setTimeout(r, ms));
