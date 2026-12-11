const $ = id => document.getElementById(id);
const audio = $('audio');
const status = $('status');
const paths = {
  play: 'M7 4v16l14-8z',
  pause: 'M6 4h4v16H6zm8 0h4v16h-4z',
  previous: 'M5 5h2v14H5zm14 0v14L8 12z',
  next: 'M17 5h2v14h-2zM5 5v14l11-7z',
  volume: 'M3 9h4l5-4v14l-5-4H3z M15 8a6 6 0 0 1 0 8l-1.4-1.4a4 4 0 0 0 0-5.2z M18 5a10 10 0 0 1 0 14l-1.4-1.4a8 8 0 0 0 0-11.2z',
  muted: 'M3 9h4l5-4v14l-5-4H3z M15 9l2.5 2.5L20 9l1 1-2.5 2.5L21 15l-1 1-2.5-2.5L15 16l-1-1 2.5-2.5L14 10z'
};
function icon(button, name, label) {
  button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
  button.setAttribute('aria-label', label);
}


let playlists = [];
let playbackOrder = [];
let current = -1;
let selected = -1;
let trackButtons = [];
let playbackMessage = '';
let lyricsRequest;
let lyricCues = [];
let lyricLine = -1;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

const views = ['home', 'library', 'playing', 'playlist'];
const listRoute = list => '#playlist/' + encodeURIComponent(list.id ?? list.name);
const firstPosition = list => playbackOrder.findIndex(entry => entry.list === list);
const formatTime = seconds => {
  const whole = Number.isFinite(seconds) ? Math.floor(seconds) : 0;
  return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0');
};

function renderStatus() {
  const tracks = playlists[selected]?.tracks;
  const missing = tracks?.filter(track => !track.file).length ?? 0;
  status.textContent = playbackMessage || (tracks?.length === 0 ? '这个歌单还没有歌曲。'
    : missing ? `${missing} 首歌曲未找到对应文件。` : '');
  status.hidden = !status.textContent;
  $('stage-status').textContent = playbackMessage;
  $('stage-status').hidden = !playbackMessage;
}

function syncPlayback() {
  const playing = !audio.paused && !audio.ended && !audio.error;
  document.body.classList.toggle('is-playing', playing);
  const active = playbackOrder[current];
  for (const prefix of ['', 'big-']) {
    const toggle = $(prefix + 'toggle');
    icon(toggle, playing ? 'pause' : 'play', playing ? '暂停' : '播放');
    toggle.disabled = !active;
    $(prefix + 'previous').disabled = current <= 0;
    $(prefix + 'next').disabled = current < 0 || current + 1 >= playbackOrder.length;
  }
  trackButtons.forEach((button, index) => {
    const isCurrent = active && active.list === selected && active.index === index;
    if (isCurrent) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
    const number = playlists[selected].tracks[index].number ?? String(index + 1).padStart(2, '0');
    button.firstElementChild.textContent = isCurrent && playing ? '▶' : number;
  });
}

async function resume() {
  const attempt = current;
  playbackMessage = '';
  renderStatus();
  try {
    await audio.play();
  } catch (error) {
    if (attempt !== current || error.name === 'AbortError') return;
    playbackMessage = '这首歌无法播放，请重试或切换到下一首。';
    renderStatus();
    syncPlayback();
  }
}

function play(position, restart = false) {
  const entry = playbackOrder[position];
  if (!entry) return;
  if (position === current && !audio.error) {
    if (restart) audio.currentTime = 0;
    void resume();
    return;
  }
  const list = playlists[entry.list];
  const track = entry.track;
  current = position;
  $('now-title').textContent = track.title;
  $('now-artist').textContent = track.artist || list.name;
  $('playing-title').textContent = track.title;
  $('playing-artist').textContent = track.artist;
  if (!reducedMotion.matches) {
    for (const id of ['playing-title', 'playing-artist', 'now-title', 'now-artist']) {
      const label = $(id);
      label.getAnimations().forEach(animation => animation.cancel());
      label.animate(
        [{ opacity: .25, transform: 'translateY(5px)' }, { opacity: 1, transform: 'translateY(0)' }],
        { duration: 240, easing: 'cubic-bezier(.2,.65,.3,1)' }
      );
    }
  }
  $('playing-list').textContent = list.name + ' ↗';
  $('playing-list').href = listRoute(list);
  audio.src = 'songs/' + encodeURIComponent(track.file);
  void loadLyrics(track.lyrics);
  renderQueue();
  updateTime();
  syncPlayback();
  void resume();
}

function togglePlayback() {
  if (current < 0) return;
  if (audio.paused || audio.ended || audio.error) play(current);
  else audio.pause();
}

function parseLyrics(source) {
  const shift = Number(source.match(/\[offset:\s*([+-]?\d+)\s*\]/i)?.[1] ?? 0) / 1000;
  const stamp = /\[(\d+):([0-5]?\d)(?:[.:](\d{1,3}))?\]/g;
  const cues = new Map();
  for (const line of source.split(/\r?\n/u)) {
    const lyric = line.replace(stamp, '').trim();
    if (!lyric) continue;
    for (const [, minutes, seconds, fraction = ''] of line.matchAll(stamp)) {
      const time = Math.max(0, Number(minutes) * 60 + Number(seconds) + Number('0.' + fraction) - shift);
      const lines = cues.get(time) ?? [];
      if (!lines.includes(lyric)) lines.push(lyric);
      cues.set(time, lines);
    }
  }
  return [...cues].sort(([a], [b]) => a - b).map(([time, lines]) => ({ time, text: lines.join('\n') }));
}

async function loadLyrics(file) {
  lyricsRequest?.abort();
  lyricCues = [];
  lyricLine = -1;
  const list = $('lyrics-lines');
  const message = $('lyrics-status');
  list.replaceChildren();
  list.hidden = true;
  message.hidden = false;
  message.textContent = file ? '正在加载歌词…' : '这首歌暂时没有歌词。';
  if (!file) return;
  const request = new AbortController();
  lyricsRequest = request;
  try {
    const response = await fetch('songs/' + encodeURIComponent(file), { signal: request.signal });
    if (!response.ok) throw new Error('Lyrics unavailable');
    const cues = parseLyrics(await response.text());
    if (request.signal.aborted) return;
    if (!cues.length) {
      message.textContent = '这个歌词文件没有可同步的时间标签。';
      return;
    }
    lyricCues = cues;
    list.replaceChildren(...cues.map(({ time, text }) => {
      const row = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = text;
      button.addEventListener('click', () => {
        audio.currentTime = Number.isFinite(audio.duration) ? Math.min(time, audio.duration) : time;
      });
      row.append(button);
      return row;
    }));
    list.hidden = false;
    message.hidden = true;
    updateLyrics(true);
  } catch {
    if (!request.signal.aborted) message.textContent = '无法载入歌词。';
  }
}

function updateLyrics(forceScroll = false) {
  const list = $('lyrics-lines');
  if (list.hidden) return;
  let from = 0;
  let to = lyricCues.length;
  while (from < to) {
    const middle = Math.floor((from + to) / 2);
    if (lyricCues[middle].time <= audio.currentTime + .015) from = middle + 1;
    else to = middle;
  }
  const index = from - 1;
  if (index === lyricLine && !forceScroll) return;
  const follow = !forceScroll && index === lyricLine + 1 && !audio.seeking &&
    !audio.paused && !reducedMotion.matches;
  list.children[lyricLine]?.firstElementChild.removeAttribute('aria-current');
  lyricLine = index;
  const row = list.children[index];
  row?.firstElementChild.setAttribute('aria-current', 'true');
  if (!$('playing-view').hidden) {
    const top = row ? row.offsetTop - (list.clientHeight - row.offsetHeight) / 2 : 0;
    list.scrollTo({ top: Math.max(0, top), behavior: follow ? 'smooth' : 'instant' });
  }
}

function trackRow(track, list, index) {
  const row = document.createElement('li');
  const button = document.createElement('button');
  const number = document.createElement('span');
  const info = document.createElement('span');
  const title = document.createElement('strong');
  const artist = document.createElement('span');
  const action = document.createElement('span');
  button.type = 'button';
  button.className = 'track';
  button.disabled = !track.file;
  number.className = 'track-index';
  number.setAttribute('aria-hidden', 'true');
  number.textContent = track.number ?? String(index + 1).padStart(2, '0');
  if (track.number) row.value = Number(track.number.normalize('NFKC'));
  title.className = 'track-title';
  title.textContent = track.title;
  artist.className = 'track-artist';
  artist.textContent = track.artist;
  action.className = 'track-action';
  action.textContent = track.file ? '▷' : '未找到文件';
  if (track.file) action.setAttribute('aria-hidden', 'true');
  info.append(title, artist);
  button.append(number, info, action);
  button.addEventListener('click', () => {
    const position = playbackOrder.findIndex(entry => entry.list === list && entry.index === index);
    if (position === current) togglePlayback();
    else play(position);
  });
  row.append(button);
  return row;
}

function renderQueue() {
  const active = playbackOrder[current];
  const following = playbackOrder.slice(current + 1);
  const sameList = following.filter(entry => entry.list === active.list);
  const nextList = following.find(entry => entry.list !== active.list);
  $('queue-tracks').replaceChildren(...sameList.map(({ track, list, index }) => trackRow(track, list, index)));
  $('queue-empty').hidden = sameList.length > 0 || Boolean(nextList);
  $('queue-empty').textContent = '已到最后一个歌单的末尾。';
  const next = $('next-list');
  next.hidden = !nextList;
  if (nextList) {
    const list = playlists[nextList.list];
    next.href = listRoute(list);
    next.textContent = '下一个歌单 · ' + list.name + ' →';
  }
}

function renderPlaylist(index) {
  selected = index;
  const list = playlists[index];
  $('playlist-title').textContent = list.name;
  $('count').textContent = `${list.tracks.length} 首歌曲`;
  $('play-list').disabled = firstPosition(index) < 0;
  const description = $('playlist-description');
  description.replaceChildren(...(list.description ?? []).map(paragraph => {
    const element = document.createElement('p');
    element.textContent = paragraph;
    return element;
  }));
  description.hidden = !description.childElementCount;

  const groups = new Map();
  const ungrouped = document.createElement('ol');
  ungrouped.className = 'track-list';
  const chapters = (list.chapters ?? []).map((heading, chapter) => {
    const section = document.createElement('section');
    const title = document.createElement('h3');
    const orderedList = document.createElement('ol');
    section.className = 'playlist-chapter';
    title.textContent = heading;
    orderedList.className = 'track-list';
    section.append(title, orderedList);
    groups.set(chapter, orderedList);
    return section;
  });
  trackButtons = list.tracks.map((track, i) => {
    const row = trackRow(track, index, i);
    (groups.get(track.chapter) ?? ungrouped).append(row);
    return row.firstElementChild;
  });
  $('tracks').replaceChildren(...(ungrouped.childElementCount ? [ungrouped] : []), ...chapters);
  renderStatus();
  syncPlayback();
}

function updateTime() {
  const duration = audio.duration;
  const canSeek = Number.isFinite(duration) && duration > 0;
  for (const prefix of ['', 'big-']) {
    const seek = $(prefix + 'seek');
    seek.disabled = !canSeek;
    seek.max = canSeek ? duration : 1;
    seek.value = canSeek ? audio.currentTime : 0;
    seek.style.setProperty('--progress', canSeek ? `${audio.currentTime / duration * 100}%` : '0%');
    $(prefix + 'elapsed').textContent = formatTime(audio.currentTime);
    $(prefix + 'duration').textContent = formatTime(duration);
  }
  updateLyrics();
}

function updateVolume() {
  $('volume').value = audio.muted ? 0 : audio.volume;
  $('volume').style.setProperty('--progress', `${Number($('volume').value) * 100}%`);
  const silent = audio.muted || audio.volume === 0;
  icon($('mute'), silent ? 'muted' : 'volume', silent ? '取消静音' : '静音');
}

for (const prefix of ['', 'big-']) {
  icon($(prefix + 'previous'), 'previous', '上一首');
  icon($(prefix + 'next'), 'next', '下一首');
  $(prefix + 'toggle').addEventListener('click', togglePlayback);
  $(prefix + 'previous').addEventListener('click', () => play(current - 1));
  $(prefix + 'next').addEventListener('click', () => play(current + 1));
  $(prefix + 'seek').addEventListener('input', event => { audio.currentTime = Number(event.target.value); });
}
audio.volume = Number($('volume').value);
updateVolume();
$('volume').addEventListener('input', event => {
  audio.volume = Number(event.target.value);
  audio.muted = false;
});
$('mute').addEventListener('click', () => {
  if (audio.volume === 0) {
    audio.volume = 0.8;
    audio.muted = false;
  } else audio.muted = !audio.muted;
});
audio.addEventListener('volumechange', updateVolume);
for (const event of ['timeupdate', 'durationchange', 'emptied', 'seeking']) audio.addEventListener(event, updateTime);
for (const event of ['play', 'pause', 'playing', 'error']) audio.addEventListener(event, syncPlayback);
audio.addEventListener('error', () => {
  if (current < 0) return;
  playbackMessage = '无法载入这首歌，请检查音频文件或切换到下一首。';
  renderStatus();
});
audio.addEventListener('ended', () => {
  if (current + 1 < playbackOrder.length) play(current + 1);
  else syncPlayback();
});

function renderRoute() {
  const route = location.hash;
  const index = playlists.findIndex(list => listRoute(list) === route);
  const view = index >= 0 ? 'playlist' : route === '#playing' ? 'playing'
    : route === '#library' || route.startsWith('#playlist/') ? 'library' : 'home';
  for (const page of views) $(page + '-view').hidden = page !== view;
  document.querySelectorAll('.primary-nav a').forEach(link => {
    if (link.dataset.view === (view === 'playlist' ? 'library' : view)) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  if (index >= 0) renderPlaylist(index);
  if (view === 'playing') updateLyrics(true);
  const titles = { library: '歌单库', playing: '正在播放', playlist: playlists[index]?.name };
  document.title = view === 'home' ? '夜间唱片室' : titles[view] + ' · 夜间唱片室';
}

function playlistCard(list) {
  const link = document.createElement('a');
  link.className = 'playlist-card';
  link.href = listRoute(list);
  link.innerHTML = '<span class="card-cover" aria-hidden="true"></span><span class="card-copy"><strong></strong><small></small></span><span class="card-arrow" aria-hidden="true">›</span>';
  link.querySelector('strong').textContent = list.name;
  const chapters = list.chapters?.length;
  link.querySelector('small').textContent = chapters
    ? `${chapters} 章 · ${list.tracks.length} 首歌曲` : list.tracks.length + ' 首歌曲';
  return link;
}

$('home-play').addEventListener('click', () => {
  if (!playbackOrder.length) return;
  play(0, true);
  location.hash = '#playing';
});
$('play-list').addEventListener('click', () => play(firstPosition(selected), true));
window.addEventListener('hashchange', () => {
  renderRoute();
  window.scrollTo(0, 0);
});
renderRoute();
syncPlayback();

try {
  const response = await fetch('library.json');
  if (!response.ok) throw new Error('Library unavailable');
  playlists = await response.json();
  playbackOrder = playlists.flatMap((playlist, list) =>
    playlist.tracks.flatMap((track, index) => track.file ? [{ list, index, track }] : []));
  $('home-lists').replaceChildren(...playlists.map(playlistCard));
  $('library-lists').replaceChildren(...playlists.map(playlistCard));
  $('library-count').textContent = playlists.length ? `${playlists.length} 个歌单` : '音乐库里还没有歌单。';
  const first = playlists[playbackOrder[0]?.list] ?? playlists[0];
  $('home-play').disabled = playbackOrder.length === 0;
  if (playbackOrder.length) $('home-play').textContent = '▶ 播放 ' + first.name;
  if (first?.description?.[0]) {
    $('home-intro').textContent = first.description[0];
    $('home-intro').hidden = false;
  }
  if (!playlists.length) $('home-lists').textContent = '音乐库里还没有歌单。';
  renderRoute();
} catch {
  $('library-count').textContent = '无法加载歌单。';
  $('home-lists').textContent = '无法加载歌单。';
}
