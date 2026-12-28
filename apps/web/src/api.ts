import type { ImageGenStatus, Job, Settings, Source, Health } from './types';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, { cache: 'no-store', ...init });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const detail = typeof body.detail === 'string' ? body.detail : `请求未完成（HTTP ${response.status}）`;
    throw new Error(detail);
  }
  return response.json() as Promise<T>;
}
const json = (method: string, data?: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
const jobPath = (id: string) => `/jobs/${encodeURIComponent(id)}`;
export const api = {
  library: (query: string) => request<{id: string; title: string; author: string; date: string; excerpt: string}[]>('/library?q=' + encodeURIComponent(query)),
  health: () => request<Health>('/health'),
  jobs: (limit = 50, offset = 0) => request<Job[]>(`/jobs?limit=${limit}&offset=${offset}`),
  job: (id: string) => request<Job>(jobPath(id)),
  resolve: (input: string, page?: number) => request<Source>('/resolve', json('POST', { input, ...(page ? { page } : {}) })),
  create: (body: FormData) => request<Job>('/jobs', { method: 'POST', body }),
  demo: () => request<Job>('/demo', json('POST')),
  action: (id: string, action: 'retry' | 'cancel') => request<Job>(`${jobPath(id)}/${action}`, json('POST')),
  supplement: (id: string, body: FormData) => request<Job>(`${jobPath(id)}/input`, { method: 'POST', body }),
  saveMarkdown: (id: string, markdown: string) => request<Job>(`${jobPath(id)}/markdown`, json('PUT', { markdown })),
  saveDiagram: (id: string, diagram: string, source: string) => request<Job>(`${jobPath(id)}/diagrams/${encodeURIComponent(diagram)}`, json('PUT', { source })),
  retryDiagram: (id: string, diagram: string) => request<Job>(`${jobPath(id)}/diagrams/${encodeURIComponent(diagram)}/retry`, json('POST')),
  regenerateDiagrams: (id: string, kinds: string[]) => request<Job>(`${jobPath(id)}/diagrams/regenerate`, json('POST', { kinds })),
  archive: (id: string) => request<{ entry_id: string; path: string; duplicate: boolean }>(`${jobPath(id)}/archive`, json('POST')),
  settings: () => request<Settings>('/settings'),
  saveSettings: (data: Record<string, unknown>) => request<Settings>('/settings', json('PUT', data)),
  testSettings: () => request<{ ok: boolean; message: string }>('/settings/test', json('POST')),
  imagegenStatus: () => request<ImageGenStatus>('/imagegen/status'),
  previewIllustration: (id: string, body: FormData) => request<{ job: Job; preview: { id: string } }>(`${jobPath(id)}/illustrations/previews`, { method: 'POST', body }),
  acceptIllustration: (id: string, previewId: string) => request<Job>(`${jobPath(id)}/illustrations/previews/${encodeURIComponent(previewId)}/accept`, json('POST')),
  rejectIllustration: (id: string, previewId: string) => request<Job>(`${jobPath(id)}/illustrations/previews/${encodeURIComponent(previewId)}/reject`, json('POST')),
};
export const assetUrl = (jobId: string, filename: string, revision?: number) => `/api/jobs/${encodeURIComponent(jobId)}/assets/${encodeURIComponent(filename)}${revision ? `?revision=${revision}` : ''}`;
export const downloadUrl = (jobId: string, format: 'md' | 'zip' | 'html') => `/api/jobs/${encodeURIComponent(jobId)}/download?format=${format}`;
export const originalAssetUrl = (jobId: string, index: number) => `/api/jobs/${encodeURIComponent(jobId)}/originals/${index}`;
export const illustrationPreviewUrl = (jobId: string, previewId: string) => `/api/jobs/${encodeURIComponent(jobId)}/illustrations/previews/${encodeURIComponent(previewId)}`;
