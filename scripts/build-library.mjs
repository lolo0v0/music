import { readdir, readFile, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const audio = /\.(mp3|m4a|aac|wav|ogg|opus|flac|webm|aiff?)$/i;
const normalize = value => value.normalize('NFC').toLowerCase();
const normalizeTitle = value => value.normalize('NFKC').trim().toLowerCase();
const titleLine = /^《(.+)》$/u;
const chapterLine = /^第[零〇一二三四五六七八九十百千两\d０-９]+[章节篇部]\s*[｜|]\s*\S/u;
const trackLine = /^([0-9０-９]+)[.．、]\s*(\S.*)$/u;
const listFiles = async (folder, pattern) => (await readdir(new URL(folder, root), { withFileTypes: true }))
  .filter(file => file.isFile() && pattern.test(file.name))
  .map(file => file.name)
  .sort((a, b) => a.localeCompare(b, 'zh-CN'));

const songs = await listFiles('songs/', audio);
const lyricsFiles = await listFiles('songs/', /\.lrc$/i);
const lists = await listFiles('playlists/', /\.pl$/i);
const playlists = [];
let unmatched = 0;

function resolveTrack(entry, file, fields) {
  const [label, targetFile, artistOverride] = fields.number ? entry.split(/\s+[|｜]\s+/u) : [entry];
  const target = targetFile || label;
  const name = normalize(target);
  const exact = songs.includes(target) ? [target] : songs.filter(song => normalize(song) === name);
  const basenames = exact.length || audio.test(target)
    ? exact
    : songs.filter(song => normalize(song.replace(audio, '')) === name);
  const candidates = basenames.length || !fields.number || audio.test(target)
    ? basenames
    : songs.filter(song => normalizeTitle(song.replace(audio, '').split(' - ')[0]) === normalizeTitle(target));
  const match = candidates.length === 1 ? candidates[0] : null;
  const lyricsName = match?.replace(audio, '.lrc');
  const lyrics = lyricsName && (lyricsFiles.find(name => name === lyricsName)
    ?? lyricsFiles.find(name => normalize(name) === normalize(lyricsName)));
  if (!match) {
    unmatched++;
    console.warn(`[${file}] ${target}：${candidates.length ? '多个匹配' : '未找到音乐文件'}`);
  }
  const [title, ...artist] = (match ?? label).replace(audio, '').split(' - ');
  const displayTitle = targetFile || (fields.number && !basenames.length && !audio.test(label))
    ? label : title;
  return { title: displayTitle, artist: artistOverride ?? artist.join(' - '), file: match, ...(lyrics && { lyrics }), ...fields };
}

for (const file of lists) {
  const source = await readFile(new URL('playlists/' + encodeURIComponent(file), root), 'utf8');
  const id = file.replace(/\.pl$/i, '');
  const lines = source.split(/\r?\n/).map(line => line.trim());
  const first = lines.findIndex(Boolean);
  const heading = titleLine.exec(lines[first] ?? '');
  const structured = heading || lines.some(line => chapterLine.test(line));
  if (!structured) {
    playlists.push({ name: id, tracks: lines.filter(Boolean).map(entry => resolveTrack(entry, file, {})) });
    continue;
  }

  const intro = [];
  const chapters = [];
  const tracks = [];
  let chapter = -1;
  for (const line of lines.slice(heading ? first + 1 : 0)) {
    if (chapterLine.test(line)) {
      chapter = chapters.push(line) - 1;
      continue;
    }
    const track = trackLine.exec(line);
    if (track) {
      tracks.push(resolveTrack(track[2], file, { number: track[1], chapter }));
    } else if (chapter === -1 && !tracks.length) {
      intro.push(line);
    } else if (line) {
      console.warn(`[${file}] 无法识别的行，请为曲目添加编号：${line}`);
    }
  }
  const description = intro.join('\n').trim().split(/\n{2,}/u).filter(Boolean);
  playlists.push({ id, name: heading?.[1].trim() || id, description, chapters, tracks });
}

await writeFile(new URL('library.json', root), JSON.stringify(playlists, null, 2) + '\n');
console.log(`已生成 ${playlists.length} 个歌单，${unmatched} 首未匹配。`);
