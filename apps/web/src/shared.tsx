import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { LoaderCircle, Inbox, AlertCircle, X } from 'lucide-react';
import type { Job, Settings } from './types';

export const statusLabels: Record<string, string> = { queued: '排队中', running: '处理中', waiting_input: '待补充材料', failed: '处理失败', cancelled: '已取消', interrupted: '等待恢复', ready: '已完成' };
export const stageLabels: Record<string, string> = { queued: '等待开始', resolving: '识别视频', extracting: '获取字幕', transcribing: '本地转写', organizing: '整理知识', rendering: '绘制图示', ready: '处理完成' };
export const diagramLabels: Record<string, string> = { mindmap: '思维导图', structure: '结构图', process: '过程示例' };
export const depthLabels: Record<string, string> = { quick: '速记', standard: '标准', deep: '深入' };
export const isActive = (job: Job) => ['queued', 'running'].includes(job.status);
export const isDemo = (job: Job) => Boolean(job.is_demo || job.demo || job.options?.is_demo || job.options?.demo || job.source?.is_demo || job.read_only);
export const modelConfigured = (settings: Settings | null) => Boolean(settings?.configured && settings.has_api_key && settings.base_url?.trim() && settings.model?.trim());

export function Button({ children, busy, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean }) {
  return <button className={`button ${className}`} {...props} disabled={props.disabled || busy}>{busy && <LoaderCircle size={16} className="spin" />}{children}</button>;
}
export function Badge({ status, children }: { status?: string; children?: ReactNode }) {
  return <span className={`badge badge-${status || 'muted'}`}>{status && <span className={status === 'running' ? 'status-dot pulse' : 'status-dot'} />}{children || statusLabels[status || ''] || status}</span>;
}
export function EmptyState({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return <div className="empty-state"><div className="empty-icon">{icon || <Inbox size={28} strokeWidth={1.4} />}</div><h3>{title}</h3>{children && <p>{children}</p>}</div>;
}
export function Alert({ children, kind = 'info', onClose }: { children: ReactNode; kind?: 'info' | 'error' | 'success'; onClose?: () => void }) {
  return <div className={`alert alert-${kind}`} role={kind === 'error' ? 'alert' : 'status'}><AlertCircle size={17} className="shrink" /><div>{children}</div>{onClose && <button type="button" className="icon-button" onClick={onClose} aria-label="关闭提示"><X size={16} /></button>}</div>;
}
export function dateLabel(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '时间未知' : date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
}
export function errorMessage(error: unknown) { return error instanceof Error ? error.message : '操作未完成，请重试。'; }
