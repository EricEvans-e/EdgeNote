export type JobStatus = 'queued' | 'running' | 'waiting_input' | 'failed' | 'cancelled' | 'interrupted' | 'ready';
export interface Coverage {
  alignment_warnings?: string[];
  visuals_read?: boolean;
  visual_review?: { selected_times?: string[]; full_video_review?: boolean; [key: string]: unknown };
  [key: string]: unknown;
}
export interface Source {
  bvid?: string | null; aid?: number | null; cid?: number | null; page?: number | null;
  title?: string | null; author?: string | null; url?: string | null; cover?: string | null;
  duration_seconds?: number | null; source_published_at?: string | null;
  pages?: { page: number; cid?: number; title: string; duration_seconds?: number }[];
  subtitle_tracks?: { id: string; language: string; label: string; auto_generated: boolean }[];
  subtitle_status?: string;
  extraction_method?: string; coverage?: string | Coverage | null; subtitle_language?: string; is_demo?: boolean;
  [key: string]: unknown;
}
export interface Segment {
  segment_id: string; start_ms: number; end_ms: number; text: string;
  timeline_id?: string; source_offset_ms?: number; mapped_to_original?: boolean;
  source_kind?: string; origin?: string; language?: string; is_auto?: boolean;
  alignment_warning?: string; alignment_method?: 'word' | 'segment';
  [key: string]: unknown;
}
export interface Diagram {
  id: string; kind: string; title: string; source: string; filename: string;
  svg_filename?: string | null; png_filename?: string | null; status: 'ready' | 'failed' | string; error?: string | null;
  manual_edited?: boolean;
}
export interface Claim {
  claim_id: string; text: string; kind: string; segment_ids: string[];
  [key: string]: unknown;
}
export interface DiagramSpec {
  id?: string; kind: string; title?: string;
  nodes: { id: string; label: string; kind: string; claim_refs: string[] }[];
  [key: string]: unknown;
}
export interface Note {
  title?: string; summary?: string; tags?: string[]; limitations?: string[];
  sections?: { heading: string; claims: Claim[] }[]; diagram_specs?: DiagramSpec[];
  [key: string]: unknown;
}
export interface OriginalAsset {
  path: string; kind?: string; original_filename?: string; filename?: string; markdown_path?: string;
}
export interface IllustrationAnnotation {
  text: string;
  segment_id: string;
  time_label: string;
  evidence?: { segment_id: string; time_label: string }[];
}
export interface IllustrationPreview {
  id: string; status: 'pending' | 'accepted' | string; section_heading: string;
  annotations?: IllustrationAnnotation[]; model?: string; accepted_filename?: string;
}
export interface Illustration {
  id: string; filename: string; section_heading: string; segment_ids: string[];
  model: string; sha256: string; created_at: string; accepted_at: string;
}
export interface Job {
  id: string; title: string; status: JobStatus; stage: string; progress: number; message: string;
  created_at: string; updated_at: string; source: Source;
  options: { depth?: string; diagrams?: string[]; subtitle_track_id?: string; is_demo?: boolean; demo?: boolean; [key: string]: unknown };
  segments: Segment[]; note: Note | null; markdown: string; diagrams: Diagram[];
  revision: number; manual_edited: boolean; body_edited?: boolean; error_code?: string | null; archived_path?: string | null;
  is_demo?: boolean; demo?: boolean; read_only?: boolean; extraction?: Record<string, unknown>; coverage?: Coverage | null;
  original_assets?: OriginalAsset[];
  illustration_previews?: IllustrationPreview[]; illustrations?: Illustration[];
}
export interface ImageGenStatus { configured: boolean; model?: string; message?: string }
export interface Settings {
  base_url: string; model: string; has_api_key: boolean; has_cookie: boolean;
  asr_model: string; configured: boolean; key_persisted?: boolean;
  api_mode?: 'responses' | 'chat';
  persist_key?: boolean; stream?: boolean; timeout_seconds?: number;
  context_window_tokens?: number; max_output_tokens_limit?: number;
  structured_output?: boolean; structured_output_fallback?: 'json_object' | 'prompt' | 'none';
  reasoning_effort?: 'default' | 'low' | 'medium' | 'high' | 'xhigh';
  [key: string]: unknown;
}
export interface Health { status: string; version?: string; worker_alive?: boolean }
