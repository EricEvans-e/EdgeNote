export function validateInput(value: { input: string; hasFile: boolean; timeline: string; offset: string }): string | null {
  if (!value.input.trim() && !value.hasFile) return '请粘贴视频链接，或选择一份字幕 / 本地媒体。';
  if (value.hasFile && value.timeline === 'offset' && (!value.offset.trim() || !Number.isFinite(Number(value.offset)) || Number(value.offset) < 0)) {
    return '请填写片段在原视频中的起点（非负秒数）。';
  }
  return null;
}

export function canStartJob(configured: boolean, busy: boolean, error: string | null): boolean {
  return configured && !busy && !error;
}

export function formatTime(ms: number): string {
  const seconds = Math.floor(Math.max(0, Number.isFinite(ms) ? ms : 0) / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const tail = String(seconds % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${tail}` : `${String(minutes).padStart(2, '0')}:${tail}`;
}

export function originalVideoLink(source: { url?: string | null; page?: number | null }, segment: { start_ms: number; end_ms: number; timeline_id?: string; source_offset_ms?: number; mapped_to_original?: boolean }): string | null {
  if (!source.url || segment.timeline_id === 'local' || !(segment.timeline_id === 'original' || segment.mapped_to_original === true)) return null;
  if (!Number.isFinite(segment.start_ms) || segment.start_ms < 0) return null;
  try {
    const url = new URL(source.url);
    if (url.protocol !== 'https:' || !['www.bilibili.com', 'bilibili.com', 'm.bilibili.com'].includes(url.hostname)) return null;
    if (!url.pathname.startsWith('/video/')) return null;
    if (source.page) url.searchParams.set('p', String(source.page));
    url.searchParams.set('t', String(Math.floor(segment.start_ms / 1000)));
    url.hash = '';
    return url.toString();
  } catch { return null; }
}
